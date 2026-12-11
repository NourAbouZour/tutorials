<?php
/** GET: reaction and download counts for every guide, plus the public key for notifications. */

declare(strict_types=1);

require __DIR__ . '/_lib.php';
require __DIR__ . '/_push.php';

try {
    $stats = [];
    foreach (db()->query('SELECT word, kind, n FROM counters WHERE n > 0') as $row) {
        $stats[$row['word']][$row['kind']] = (int) $row['n'];
    }

    // Visitors keep the "new guide" check ticking (there is no cron on this hosting).
    if (is_live_site() && time() - (int) meta_get('last_check', '0') > 300) {
        try {
            check_new_guides();
        } catch (Throwable $e) {
            log_line('errors.log', 'check_new_guides: ' . $e->getMessage());
        }
    }

    send_json(['stats' => (object) $stats, 'pushKey' => vapid_public_key()]);
} catch (Throwable $e) {
    log_line('errors.log', 'stats: ' . $e->getMessage());
    send_json(['stats' => new stdClass(), 'pushKey' => null]);
}
