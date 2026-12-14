<?php
/**
 * Holiday markers (work item 8) for the 7-day forecast and today's date.
 *
 * Public set (in the repo): BC statutory holidays, plus Boxing Day, New Year's Eve, Halloween,
 * Valentine's Day and St. Patrick's Day. Christmas Eve is deliberately not included.
 * Personal set: php/holidays.local.json (NOT committed; template: php/holidays.example.json).
 *
 * Check the personal file after editing:   php /var/www/html/php/holidays.php --check
 * Show what is marked in a year:            php /var/www/html/php/holidays.php --year 2027
 */

const HOLIDAY_ICONS = ['maple', 'star', 'heart', 'tree', 'gift', 'pumpkin', 'shamrock', 'sparkle', 'cake', 'rings', 'flag', 'dot'];

/** Easter Sunday (Gregorian, anonymous algorithm) as [month, day]. No ext-calendar needed. */
function holiday_easter(int $y): array {
    $a = $y % 19; $b = intdiv($y, 100); $c = $y % 100; $d = intdiv($b, 4); $e = $b % 4;
    $f = intdiv($b + 8, 25); $g = intdiv($b - $f + 1, 3); $h = (19 * $a + $b - $d - $g + 15) % 30;
    $i = intdiv($c, 4); $k = $c % 4; $l = (32 + 2 * $e + 2 * $i - $h - $k) % 7;
    $m = intdiv($a + 11 * $h + 22 * $l, 451);
    $month = intdiv($h + $l - 7 * $m + 114, 31); $day = (($h + $l - 7 * $m + 114) % 31) + 1;
    return [$month, $day];
}

/** n-th (1-based) given weekday (1 = Mon .. 7 = Sun) of a month, as 'Y-m-d'. */
function holiday_nth_weekday(int $y, int $mon, int $dow, int $n): string {
    $first = (int) date('N', mktime(12, 0, 0, $mon, 1, $y));
    $day = 1 + (($dow - $first + 7) % 7) + 7 * ($n - 1);
    return sprintf('%04d-%02d-%02d', $y, $mon, $day);
}

/** Public holidays of year $y: ['Y-m-d' => [[name, icon], ...]]. */
function holidays_public(int $y): array {
    $h = [];
    $add = function (string $ymd, string $name, string $icon) use (&$h) { $h[$ymd][] = [$name, $icon]; };
    $d = fn(int $m, int $day) => sprintf('%04d-%02d-%02d', $y, $m, $day);
    // BC statutory holidays (Employment Standards Act)
    $add($d(1, 1), "New Year's Day", 'sparkle');
    $add(holiday_nth_weekday($y, 2, 1, 3), 'Family Day', 'maple');
    [$em, $ed] = holiday_easter($y);
    $add(date('Y-m-d', mktime(12, 0, 0, $em, $ed - 2, $y)), 'Good Friday', 'maple');
    $may25 = (int) date('N', mktime(12, 0, 0, 5, 25, $y));                 // Victoria Day: last Monday before May 25
    $add(date('Y-m-d', mktime(12, 0, 0, 5, 25 - (($may25 - 1 + 7) % 7 ?: 7), $y)), 'Victoria Day', 'maple');
    $add($d(7, 1), 'Canada Day', 'maple');
    if ((int) date('N', mktime(12, 0, 0, 7, 1, $y)) === 7) $add($d(7, 2), 'Canada Day (observed)', 'maple');
    $add(holiday_nth_weekday($y, 8, 1, 1), 'BC Day', 'maple');
    $add(holiday_nth_weekday($y, 9, 1, 1), 'Labour Day', 'maple');
    if ($y >= 2023) $add($d(9, 30), 'National Day for Truth and Reconciliation', 'maple');
    $add(holiday_nth_weekday($y, 10, 1, 2), 'Thanksgiving', 'maple');
    $add($d(11, 11), 'Remembrance Day', 'maple');
    $add($d(12, 25), 'Christmas Day', 'tree');
    // Also marked (not BC stats)
    $add($d(12, 26), 'Boxing Day', 'gift');
    $add($d(12, 31), "New Year's Eve", 'sparkle');
    $add($d(10, 31), 'Halloween', 'pumpkin');
    $add($d(2, 14), "Valentine's Day", 'heart');
    $add($d(3, 17), "St. Patrick's Day", 'shamrock');
    return $h;
}

/**
 * Personal holidays from holidays.local.json for year $y. Returns [map, errors].
 * Entry: {"date": "MM-DD", "name": "...", "icon": "<one of HOLIDAY_ICONS>", "since": YYYY (optional)}.
 * With "since", the name gets the count: "Wedding anniversary (12)". Feb 29 shows on Feb 28 in other years.
 */
function holidays_personal(int $y, string $file): array {
    $h = []; $err = [];
    if (!is_readable($file)) return [$h, is_file($file) ? ["$file is not readable"] : []];
    $j = json_decode((string) file_get_contents($file), true);
    if (!is_array($j) || !is_array($j['holidays'] ?? null)) return [$h, ["$file: not valid JSON or no \"holidays\" list"]];
    foreach ($j['holidays'] as $n => $e) {
        $where = "entry " . ($n + 1);
        if (!is_array($e) || !preg_match('/^(\d{2})-(\d{2})$/', (string) ($e['date'] ?? ''), $m) || !checkdate((int) $m[1], (int) $m[2], 2024)) {
            $err[] = "$where: \"date\" must be MM-DD"; continue;
        }
        $name = trim((string) ($e['name'] ?? ''));
        if ($name === '' || mb_strlen($name) > 60) { $err[] = "$where: \"name\" must be 1-60 characters"; continue; }
        $icon = (string) ($e['icon'] ?? 'star');
        if (!in_array($icon, HOLIDAY_ICONS, true)) { $err[] = "$where: unknown icon \"$icon\" (use: " . implode(', ', HOLIDAY_ICONS) . ")"; $icon = 'star'; }
        [$mon, $day] = [(int) $m[1], (int) $m[2]];
        if ($mon === 2 && $day === 29 && !checkdate(2, 29, $y)) $day = 28;
        if (isset($e['since'])) {
            if (is_int($e['since']) && $e['since'] > 1900 && $e['since'] <= $y) {
                if ($y > $e['since']) $name .= ' (' . ($y - $e['since']) . ')';
            } else {
                $err[] = "$where: \"since\" must be a year like 2014";
            }
        }
        $h[sprintf('%04d-%02d-%02d', $y, $mon, $day)][] = [$name, $icon];
    }
    return [$h, $err];
}

/** All markers for a 'Y-m-d' date: [[name, icon], ...] (personal first). Cached per year. */
function holidays_on(string $ymd): array {
    static $cache = [];
    $y = (int) substr($ymd, 0, 4);
    if (!isset($cache[$y])) {
        [$p, $err] = holidays_personal($y, __DIR__ . '/holidays.local.json');
        foreach ($err as $e) error_log("holidays.local.json: $e");
        $cache[$y] = array_merge_recursive($p, holidays_public($y));
    }
    return $cache[$y][$ymd] ?? [];
}

/** Small inline SVG markers (max 2) for a date, with the names as a tooltip. Empty string if none. */
function holiday_markers(string $ymd): string {
    $list = array_slice(holidays_on($ymd), 0, 2);
    if (!$list) return '';
    $paths = [
        'maple'    => '<path d="M8 1l1.2 2.6 1.8-.8-.5 3.2 2-.9.5 1.4 2-.3-1.2 2.4.9.6-3.4 2 .3 1.2L8 12l-3.6.4.3-1.2-3.4-2 .9-.6L1 6.2l2 .3.5-1.4 2 .9-.5-3.2 1.8.8z"/><path d="M7.6 12h.8v3h-.8z"/>',
        'star'     => '<path d="M8 1.5l1.9 4 4.4.5-3.3 3 .9 4.4L8 11.2 4.1 13.4l.9-4.4-3.3-3 4.4-.5z"/>',
        'heart'    => '<path d="M8 14S1.5 9.6 1.5 5.6A3.1 3.1 0 0 1 8 4a3.1 3.1 0 0 1 6.5 1.6C14.5 9.6 8 14 8 14z"/>',
        'tree'     => '<path d="M8 1l4.5 6h-2.2l3.2 4.5H9v3H7v-3H2.5L5.7 7H3.5z"/>',
        'gift'     => '<path d="M2 6h12v2.5H2zM3 9h10v5.5H3z"/><path d="M7.2 6h1.6v8.5H7.2z" fill-opacity=".4"/><path d="M8 6C6 2.5 3.5 3.5 5.5 6M8 6c2-3.5 4.5-2.5 2.5 0" fill="none" stroke="currentColor" stroke-width="1"/>',
        'pumpkin'  => '<ellipse cx="8" cy="9.5" rx="6" ry="5"/><path d="M7.4 2h1.4l.4 3h-2z"/>',
        'shamrock' => '<circle cx="8" cy="4.6" r="2.6"/><circle cx="4.9" cy="8.6" r="2.6"/><circle cx="11.1" cy="8.6" r="2.6"/><path d="M7.5 9h1l.6 6h-1.2z"/>',
        'sparkle'  => '<path d="M8 1l1.3 5.7L15 8l-5.7 1.3L8 15l-1.3-5.7L1 8l5.7-1.3z"/>',
        'cake'     => '<path d="M2.5 9h11v5.5h-11zM4 6.5h8V9H4z"/><path d="M7.4 2.5h1.2v4H7.4z"/><circle cx="8" cy="2" r="1"/>',
        'rings'    => '<circle cx="5.8" cy="9" r="3.6" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="10.2" cy="9" r="3.6" fill="none" stroke="currentColor" stroke-width="1.5"/>',
        'flag'     => '<path d="M3 1.5h1.3v13H3z"/><path d="M4.3 2h9l-2.2 3 2.2 3h-9z"/>',
        'dot'      => '<circle cx="8" cy="8" r="3.5"/>',
    ];
    $out = '';
    foreach ($list as [$name, $icon]) {
        $t = htmlspecialchars($name, ENT_QUOTES);
        $out .= "<svg class='hol hol-$icon' viewBox='0 0 16 16' role='img' aria-label='$t'><title>$t</title>" . ($paths[$icon] ?? $paths['star']) . "</svg>";
    }
    return "<span class='hol-markers'>$out</span>";
}

// CLI: validate the personal file / list a year
if (PHP_SAPI === 'cli' && realpath($_SERVER['argv'][0] ?? '') === __FILE__) {
    date_default_timezone_set('America/Vancouver');
    $args = array_slice($_SERVER['argv'], 1);
    $y = (int) (($i = array_search('--year', $args, true)) !== false ? ($args[$i + 1] ?? date('Y')) : date('Y'));
    [$p, $err] = holidays_personal($y, __DIR__ . '/holidays.local.json');
    if (in_array('--check', $args, true)) {
        echo $err ? "Problems in holidays.local.json:\n  - " . implode("\n  - ", $err) . "\n" : "holidays.local.json OK (" . count($p) . " dates)\n";
        exit($err ? 1 : 0);
    }
    $all = array_merge_recursive($p, holidays_public($y));
    ksort($all);
    foreach ($all as $ymd => $list) foreach ($list as [$n, $ic]) printf("%s %s  %-8s %s\n", $ymd, date('D', strtotime($ymd)), $ic, $n);
}
