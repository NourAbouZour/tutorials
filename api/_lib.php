<?php
/**
 * Shared helpers for the small nourabz.com backend (counters, reactions, push, chat).
 *
 * Secrets and data never live in the web folder. On the server they are in
 *   ~/domains/nourabz.com/private/      (next to public_html, not reachable from the web)
 * and for local testing in  <project>/.private/  (ignored by git).
 */

declare(strict_types=1);

const SITE_ORIGIN = 'https://nourabz.com';
const LIVE_GUIDES_URL = 'https://nourabouzour.github.io/tutorials/guides.json';

function private_dir(): string
{
    $local = dirname(__DIR__) . '/.private';
    $dir = is_dir($local) ? $local : dirname(__DIR__, 2) . '/private';
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    return $dir;
}

/** Settings from private/config.php (API key, model, limits). Missing file = empty settings. */
function config(): array
{
    static $cfg = null;
    if ($cfg === null) {
        $file = private_dir() . '/config.php';
        $cfg = is_file($file) ? (array) require $file : [];
    }
    return $cfg;
}

function is_live_site(): bool
{
    return (bool) preg_match('/(^|\.)nourabz\.com$/i', (string) ($_SERVER['HTTP_HOST'] ?? ''));
}

function send_json(array $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/** Only the site itself (and local testing) may call the write endpoints. */
function require_same_site(): void
{
    $origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($origin === '') {
        $ref = (string) ($_SERVER['HTTP_REFERER'] ?? '');
        $p = parse_url($ref);
        $origin = isset($p['scheme'], $p['host']) ? $p['scheme'] . '://' . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : '') : '';
    }
    $ok = $origin === SITE_ORIGIN
        || (!is_live_site() && preg_match('#^https?://(localhost|127\.0\.0\.1)(:\d+)?$#', $origin));
    if (!$ok) {
        send_json(['error' => 'forbidden'], 403);
    }
}

function require_post(): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        send_json(['error' => 'method'], 405);
    }
}

/** Reads a small JSON body. */
function json_body(int $maxBytes = 20000): array
{
    $raw = (string) file_get_contents('php://input', false, null, 0, $maxBytes + 1);
    if (strlen($raw) > $maxBytes) {
        send_json(['error' => 'too_large'], 413);
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo !== null) {
        return $pdo;
    }
    $pdo = new PDO('sqlite:' . private_dir() . '/data.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA journal_mode = WAL');
    $pdo->exec('PRAGMA busy_timeout = 4000');
    $pdo->exec('CREATE TABLE IF NOT EXISTS counters (word TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (word, kind))');
    $pdo->exec('CREATE TABLE IF NOT EXISTS seen (h TEXT NOT NULL, word TEXT NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (h, word, kind, day))');
    $pdo->exec('CREATE TABLE IF NOT EXISTS rate (h TEXT NOT NULL, bucket TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (h, bucket))');
    $pdo->exec('CREATE TABLE IF NOT EXISTS subs (endpoint TEXT PRIMARY KEY, created INTEGER NOT NULL, fails INTEGER NOT NULL DEFAULT 0)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    return $pdo;
}

function meta_get(string $key, ?string $default = null): ?string
{
    $st = db()->prepare('SELECT v FROM meta WHERE k = ?');
    $st->execute([$key]);
    $v = $st->fetchColumn();
    return $v === false ? $default : (string) $v;
}

function meta_set(string $key, string $value): void
{
    db()->prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')->execute([$key, $value]);
}

/** A private, salted fingerprint of the visitor's IP. The IP itself is never stored. */
function visitor_hash(): string
{
    $salt = meta_get('salt');
    if ($salt === null) {
        $salt = bin2hex(random_bytes(16));
        meta_set('salt', $salt);
    }
    $ip = (string) ($_SERVER['HTTP_X_REAL_IP'] ?? '');
    if ($ip === '' && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
        $ip = trim(explode(',', (string) $_SERVER['HTTP_X_FORWARDED_FOR'])[0]);
    }
    if ($ip === '' || filter_var($ip, FILTER_VALIDATE_IP) === false) {
        $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
    }
    return substr(hash('sha256', $salt . '|' . $ip), 0, 32);
}

/** Adds one to a rate bucket and says whether the limit is still respected. */
function rate_ok(string $who, string $bucket, int $limit): bool
{
    $pdo = db();
    $pdo->prepare('INSERT INTO rate (h, bucket, n) VALUES (?, ?, 1) ON CONFLICT(h, bucket) DO UPDATE SET n = n + 1')->execute([$who, $bucket]);
    $st = $pdo->prepare('SELECT n FROM rate WHERE h = ? AND bucket = ?');
    $st->execute([$who, $bucket]);
    return (int) $st->fetchColumn() <= $limit;
}

function http_get(string $url, int $timeout = 6): ?string
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_USERAGENT => 'nourabz-site',
    ]);
    $body = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return ($body !== false && $code === 200) ? (string) $body : null;
}

/**
 * The guide list. On the live site it comes from GitHub (where the admin panel saves),
 * cached for a few minutes; otherwise the local guides.json is used.
 */
function guides(bool $fresh = false): array
{
    static $memo = null;
    if ($memo !== null && !$fresh) {
        return $memo;
    }
    $cache = private_dir() . '/guides-cache.json';
    $json = null;
    if (is_live_site()) {
        if (!$fresh && is_file($cache) && time() - (int) filemtime($cache) < 300) {
            $json = (string) file_get_contents($cache);
        } else {
            $json = http_get(LIVE_GUIDES_URL . '?t=' . time());
            if ($json !== null && is_array(json_decode($json, true))) {
                @file_put_contents($cache, $json, LOCK_EX);
            } else {
                $json = is_file($cache) ? (string) file_get_contents($cache) : null;
            }
        }
    }
    if ($json === null) {
        $json = (string) @file_get_contents(dirname(__DIR__) . '/guides.json');
    }
    $data = json_decode($json, true);
    $memo = is_array($data) && isset($data['guides']) && is_array($data['guides']) ? $data['guides'] : [];
    return $memo;
}

/** Guides that are live on the site (drafts are left out). */
function active_guides(bool $fresh = false): array
{
    return array_values(array_filter(guides($fresh), fn ($g) => ($g['active'] ?? true) !== false && !empty($g['word'])));
}

function find_guide(string $word, bool $activeOnly = true): ?array
{
    $needle = mb_strtoupper(trim($word));
    foreach ($activeOnly ? active_guides() : guides() as $g) {
        if (mb_strtoupper((string) $g['word']) === $needle) {
            return $g;
        }
    }
    return null;
}

function log_line(string $file, string $line): void
{
    @file_put_contents(private_dir() . '/' . $file, '[' . gmdate('Y-m-d H:i:s') . '] ' . $line . "\n", FILE_APPEND | LOCK_EX);
}
