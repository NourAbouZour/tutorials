<?php
/**
 * GET              -> the newest guide (the service worker asks this when a push arrives)
 * POST {endpoint}  -> turn notifications on for this browser
 * POST {endpoint, off: true} -> turn them off
 */

declare(strict_types=1);

require __DIR__ . '/_lib.php';
require __DIR__ . '/_push.php';

try {
    if (($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') {
        $latest = json_decode((string) meta_get('latest', 'null'), true);
        send_json(['latest' => is_array($latest) ? $latest : null]);
    }

    require_post();
    require_same_site();

    $body = json_body(4000);
    $endpoint = (string) ($body['endpoint'] ?? '');
    if (!is_push_endpoint($endpoint)) {
        send_json(['error' => 'bad_request'], 400);
    }
    if (!rate_ok(visitor_hash(), 'sub:' . gmdate('Ymd'), 30)) {
        send_json(['error' => 'slow_down'], 429);
    }

    if (($body['off'] ?? false) === true) {
        db()->prepare('DELETE FROM subs WHERE endpoint = ?')->execute([$endpoint]);
        send_json(['ok' => true, 'on' => false]);
    }
    db()->prepare('INSERT OR IGNORE INTO subs (endpoint, created) VALUES (?, ?)')->execute([$endpoint, time()]);
    send_json(['ok' => true, 'on' => true]);
} catch (Throwable $e) {
    log_line('errors.log', 'push: ' . $e->getMessage());
    send_json(['error' => 'server'], 500);
}
