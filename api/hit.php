<?php
/**
 * POST {word, kind, on}
 *   kind "fire" or "like": a reaction. One per visitor per guide; "on": false takes it back.
 *   kind "download": counted once per visitor per guide per day.
 */

declare(strict_types=1);

require __DIR__ . '/_lib.php';

require_post();
require_same_site();

$body = json_body(2000);
$kind = (string) ($body['kind'] ?? '');
$on = ($body['on'] ?? true) !== false;
$guide = find_guide((string) ($body['word'] ?? ''), false);

if ($guide === null || !in_array($kind, ['fire', 'like', 'download'], true)) {
    send_json(['error' => 'bad_request'], 400);
}

try {
    $pdo = db();
    $who = visitor_hash();
    $word = (string) $guide['word'];

    if (!rate_ok($who, 'hit:' . gmdate('YmdH'), 300)) {
        send_json(['error' => 'slow_down'], 429);
    }

    $day = $kind === 'download' ? gmdate('Y-m-d') : '';
    $bump = $pdo->prepare('INSERT INTO counters (word, kind, n) VALUES (?, ?, 1) ON CONFLICT(word, kind) DO UPDATE SET n = n + 1');

    $pdo->beginTransaction();
    if ($on) {
        $ins = $pdo->prepare('INSERT OR IGNORE INTO seen (h, word, kind, day) VALUES (?, ?, ?, ?)');
        $ins->execute([$who, $word, $kind, $day]);
        if ($ins->rowCount() > 0) {
            $bump->execute([$word, $kind]);
        }
    } elseif ($kind !== 'download') {
        $del = $pdo->prepare('DELETE FROM seen WHERE h = ? AND word = ? AND kind = ? AND day = ?');
        $del->execute([$who, $word, $kind, '']);
        if ($del->rowCount() > 0) {
            $pdo->prepare('UPDATE counters SET n = MAX(n - 1, 0) WHERE word = ? AND kind = ?')->execute([$word, $kind]);
        }
    }
    $pdo->commit();

    $st = $pdo->prepare('SELECT n FROM counters WHERE word = ? AND kind = ?');
    $st->execute([$word, $kind]);
    send_json(['word' => $word, 'kind' => $kind, 'n' => (int) $st->fetchColumn()]);
} catch (Throwable $e) {
    log_line('errors.log', 'hit: ' . $e->getMessage());
    send_json(['error' => 'server'], 500);
}
