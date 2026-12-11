<?php
/**
 * POST: check right now whether a new guide went live, and notify subscribers if so.
 * The admin panel calls this after you activate a guide. It is safe for anyone to call:
 * it only ever announces guides that are really switched on in guides.json.
 */

declare(strict_types=1);

require __DIR__ . '/_lib.php';
require __DIR__ . '/_push.php';

require_post();
require_same_site();

try {
    if (time() - (int) meta_get('last_check', '0') < 20) {
        send_json(['new' => [], 'sent' => 0, 'wait' => true]);
    }
    send_json(check_new_guides());
} catch (Throwable $e) {
    log_line('errors.log', 'notify: ' . $e->getMessage());
    send_json(['error' => 'server'], 500);
}
