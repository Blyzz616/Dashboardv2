<?php
/**
 * Work item 2b: receive meteogram layout reports from the dashboard's own browser (js/main.js)
 * and append them to /var/lib/dashboard/layout.jsonl (+ layout-latest.json for ~/bin/shot).
 * Loopback only: other clients have different viewports and would pollute the record.
 * Input is whitelisted/coerced; nothing from the request is written verbatim.
 * Also takes the kiosk heartbeat ({"reason":"heartbeat"}): see below.
 */
const LOG_DIR   = '/var/lib/dashboard';
const MAX_BYTES = 2000000;   // rotate layout.jsonl -> layout.jsonl.1 beyond this

if (!in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)) { http_response_code(403); exit; }
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST')                        { http_response_code(405); exit; }
$in = json_decode((string) file_get_contents('php://input', false, null, 0, 8192), true);
if (!is_array($in))                                                       { http_response_code(400); exit; }

// Kiosk heartbeat (main.js, every 60 s from an animation frame): only refresh heartbeat.json, whose mtime
// ~/bin/dashboard-watchdog checks. Not appended to layout.jsonl.
if (($in['reason'] ?? '') === 'heartbeat') {
    $how = ($in['how'] ?? '') === 'hidden' ? 'hidden' : 'frame';
    $hb  = ['time' => date('c'), 'how' => $how];
    $fl  = $in['flare'] ?? null;                 // flare.js frame-rate state: fps now, throttle events, switched off
    if (is_array($fl)) $hb['flare'] = ['fps' => (int) ($fl['fps'] ?? 0), 'throttled' => (int) ($fl['throttled'] ?? 0),
                                       'off' => (bool) ($fl['off'] ?? false)];
    $tmp = LOG_DIR . '/.heartbeat.' . getmypid();
    if (file_put_contents($tmp, json_encode($hb) . "\n") === false) { http_response_code(500); exit; }
    rename($tmp, LOG_DIR . '/heartbeat.json');
    http_response_code(204);
    exit;
}

function box($b) {
    if (!is_array($b)) return null;
    $o = [];
    foreach (['x', 'y', 'w', 'h'] as $k) $o[$k] = (isset($b[$k]) && is_numeric($b[$k])) ? (int) $b[$k] : null;
    return $o;
}
$vp  = is_array($in['viewport'] ?? null) ? $in['viewport'] : [];
$svg = null;
if (is_array($in['svg'] ?? null)) {
    foreach (['width', 'height', 'viewBox'] as $k) {
        $v = $in['svg'][$k] ?? null;
        $svg[$k] = (is_string($v) && preg_match('/^[0-9.\s%a-z-]{1,40}$/i', $v)) ? $v : null;
    }
}
function flags($f) {
    if (!is_array($f)) return null;
    $o = [];
    foreach (['wider_than_container', 'taller_than_row', 'overlaps_clock', 'off_screen'] as $k) $o[$k] = (bool) ($f[$k] ?? false);
    return $o;
}
$box_flags     = flags($in['overflow'] ?? null) ?? [];
$content_flags = flags($in['content_overflow'] ?? null);
$src = (string) ($in['src'] ?? '');
$rec = [
    'time'         => date('c'),
    'reason'       => substr(preg_replace('/[^a-z0-9+_-]/i', '', (string) ($in['reason'] ?? '')), 0, 20),
    'src'          => preg_match('#^(\.\./)?img/(yr|forecast)\.svg$#', $src) ? basename($src) : 'other',
    'viewport'     => ['w' => (int) ($vp['w'] ?? 0), 'h' => (int) ($vp['h'] ?? 0), 'dpr' => (float) ($vp['dpr'] ?? 0)],
    'object'       => box($in['object'] ?? null),
    'content'      => box($in['content'] ?? null),
    'container'    => box($in['container'] ?? null),
    'column'       => box($in['column'] ?? null),
    'top_row'      => box($in['top_row'] ?? null),
    'clock'        => box($in['clock'] ?? null),
    'svg'          => $svg,
    'overflow'         => $box_flags,        // <object> box: informational (transparent padding)
    'content_overflow' => $content_flags,    // drawn meteogram: null if it could not be measured
    'any_overflow'     => is_array($content_flags) && in_array(true, $content_flags, true),
];
$line = json_encode($rec, JSON_UNESCAPED_SLASHES) . "\n";
$log  = LOG_DIR . '/layout.jsonl';
clearstatcache();
if (is_file($log) && filesize($log) > MAX_BYTES) @rename($log, $log . '.1');
if (file_put_contents($log, $line, FILE_APPEND | LOCK_EX) === false) { http_response_code(500); exit; }
$tmp = LOG_DIR . '/.layout-latest.' . getmypid();
if (file_put_contents($tmp, $line) !== false) rename($tmp, LOG_DIR . '/layout-latest.json');
http_response_code(204);
