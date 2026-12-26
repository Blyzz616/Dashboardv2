<?php
/**
 * Weather flare settings (work item 9) for js/flare.js.
 * Reads php/flare.local.json (NOT committed; template php/flare.example.json; Apache denies *.local.json over HTTP)
 * and returns only the known keys. Missing or broken file = defaults (flare on).
 */
header('Content-Type: application/json');
header('Cache-Control: no-store');
$out = ['enabled' => true, 'max_fps' => 24, 'resolution' => 0.5, 'intensity' => 1,
        'effects' => ['frost' => true, 'rain' => true, 'snow' => true, 'leaves' => true, 'clock' => true]];
$f = __DIR__ . '/flare.local.json';
$j = is_readable($f) ? json_decode((string) file_get_contents($f), true) : null;
if (is_array($j)) {
    if (isset($j['enabled'])) $out['enabled'] = (bool) $j['enabled'];
    if (is_numeric($j['max_fps'] ?? null)) $out['max_fps'] = max(1, min(30, (int) $j['max_fps']));
    if (is_numeric($j['resolution'] ?? null)) $out['resolution'] = max(0.25, min(1, (float) $j['resolution']));
    if (is_numeric($j['intensity'] ?? null)) $out['intensity'] = max(0, min(1, (float) $j['intensity']));
    foreach (array_keys($out['effects']) as $e) {
        if (isset($j['effects'][$e])) $out['effects'][$e] = (bool) $j['effects'][$e];
    }
} elseif (is_file($f)) {
    error_log('flare.local.json: not valid JSON, using defaults');
}
echo json_encode($out);
