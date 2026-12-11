<?php
/**
 * Web Push without a library.
 *
 * Pushes are sent with no payload, so nothing needs encrypting: the phone wakes the
 * site's service worker, which asks api/push.php which guide is new and shows it.
 * Each push is signed with the site's own key pair (VAPID), kept in the private folder.
 */

declare(strict_types=1);

function b64url(string $bin): string
{
    return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
}

/** Loads the site's signing key, creating it the first time. */
function vapid_key(): ?OpenSSLAsymmetricKey
{
    static $key = false;
    if ($key !== false) {
        return $key;
    }
    $file = private_dir() . '/vapid.pem';
    if (!is_file($file)) {
        $new = @openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
        if ($new === false || !@openssl_pkey_export($new, $pem)) {
            return $key = null;
        }
        file_put_contents($file, $pem, LOCK_EX);
        @chmod($file, 0600);
    }
    $loaded = @openssl_pkey_get_private((string) file_get_contents($file));
    return $key = ($loaded === false ? null : $loaded);
}

/** The public half, in the format browsers expect (65 bytes, base64url). */
function vapid_public_key(): ?string
{
    $key = vapid_key();
    if ($key === null) {
        return null;
    }
    $ec = openssl_pkey_get_details($key)['ec'] ?? null;
    if (!$ec) {
        return null;
    }
    return b64url("\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT));
}

/** openssl signs in DER; JWT wants the raw 64-byte r||s. */
function der_to_raw_signature(string $der): string
{
    $pos = 2;
    if (ord($der[1]) & 0x80) {
        $pos += ord($der[1]) & 0x7f;
    }
    $out = '';
    for ($i = 0; $i < 2; $i++) {
        $len = ord($der[$pos + 1]);
        $int = ltrim(substr($der, $pos + 2, $len), "\0");
        $out .= str_pad($int, 32, "\0", STR_PAD_LEFT);
        $pos += 2 + $len;
    }
    return $out;
}

function vapid_auth_header(string $endpoint): ?string
{
    $key = vapid_key();
    $pub = vapid_public_key();
    $p = parse_url($endpoint);
    if ($key === null || $pub === null || empty($p['host'])) {
        return null;
    }
    $head = b64url((string) json_encode(['typ' => 'JWT', 'alg' => 'ES256']));
    $claims = b64url((string) json_encode([
        'aud' => 'https://' . $p['host'],
        'exp' => time() + 12 * 3600,
        'sub' => SITE_ORIGIN,
    ], JSON_UNESCAPED_SLASHES));
    if (!openssl_sign($head . '.' . $claims, $der, $key, OPENSSL_ALGO_SHA256)) {
        return null;
    }
    return 'vapid t=' . $head . '.' . $claims . '.' . b64url(der_to_raw_signature($der)) . ', k=' . $pub;
}

/** Only real browser push services are accepted, so this can't be pointed at other servers. */
function is_push_endpoint(string $url): bool
{
    $p = parse_url($url);
    if (($p['scheme'] ?? '') !== 'https' || empty($p['host']) || strlen($url) > 1000) {
        return false;
    }
    return (bool) preg_match(
        '/(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/i',
        $p['host']
    );
}

/** Sends an empty push to every subscriber. Returns how many were accepted. */
function push_everyone(): int
{
    $pdo = db();
    $subs = $pdo->query('SELECT endpoint FROM subs LIMIT 5000')->fetchAll(PDO::FETCH_COLUMN);
    $sent = 0;

    foreach (array_chunk($subs, 40) as $batch) {
        $mh = curl_multi_init();
        $handles = [];
        foreach ($batch as $endpoint) {
            $auth = vapid_auth_header($endpoint);
            if ($auth === null) {
                continue;
            }
            $ch = curl_init($endpoint);
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => '',
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 10,
                CURLOPT_HTTPHEADER => ['Authorization: ' . $auth, 'TTL: 86400', 'Urgency: normal', 'Content-Length: 0'],
            ]);
            curl_multi_add_handle($mh, $ch);
            $handles[$endpoint] = $ch;
        }
        do {
            $status = curl_multi_exec($mh, $running);
            if ($running) {
                curl_multi_select($mh, 1.0);
            }
        } while ($running && $status === CURLM_OK);

        foreach ($handles as $endpoint => $ch) {
            $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            if ($code >= 200 && $code < 300) {
                $sent++;
            } elseif ($code === 404 || $code === 410) {
                $pdo->prepare('DELETE FROM subs WHERE endpoint = ?')->execute([$endpoint]); // unsubscribed
            } else {
                $pdo->prepare('UPDATE subs SET fails = fails + 1 WHERE endpoint = ?')->execute([$endpoint]);
            }
            curl_multi_remove_handle($mh, $ch);
            curl_close($ch);
        }
        curl_multi_close($mh);
    }
    $pdo->exec('DELETE FROM subs WHERE fails >= 8');
    return $sent;
}

/**
 * Looks at the live guide list and, when a guide has just been switched on,
 * remembers it as the latest and notifies subscribers.
 */
function check_new_guides(): array
{
    meta_set('last_check', (string) time());

    $active = array_map(fn ($g) => (string) $g['word'], active_guides(true));
    if ($active === []) {
        return ['new' => [], 'sent' => 0];
    }
    $knownRaw = meta_get('known_active');
    if ($knownRaw === null) {
        meta_set('known_active', (string) json_encode($active)); // first run: nothing to announce
        return ['new' => [], 'sent' => 0];
    }
    $known = (array) json_decode($knownRaw, true);
    $new = array_values(array_diff($active, $known));
    if ($new === []) {
        return ['new' => [], 'sent' => 0];
    }
    meta_set('known_active', (string) json_encode(array_values(array_unique(array_merge($known, $active)))));

    $guide = find_guide($new[0]);
    meta_set('latest', (string) json_encode([
        'word' => $new[0],
        'title' => (string) ($guide['title'] ?? ''),
        'more' => count($new) - 1,
        'at' => time(),
    ], JSON_UNESCAPED_UNICODE));

    return ['new' => $new, 'sent' => push_everyone()];
}
