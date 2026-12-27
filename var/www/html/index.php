<?php
require_once __DIR__ . '/php/holidays.php';   // holiday markers (work item 8)
// Prevent caching
header("Cache-Control: no-cache, must-revalidate"); // HTTP/1.1
header("Expires: Sat, 26 Jul 1997 05:00:00 GMT"); // Date in the past

function getLatestFile($path, $filename) {
    $filepath = $path . '/' . $filename;
    if (!file_exists($filepath)) {
        return null; // Return null if the file is not found
    }
    return $filepath;
}

$current_conditions_file = getLatestFile('/var/www/html/json', 'currently.json');
if ($current_conditions_file === null) {
    echo "Error: Current conditions file not found.";
    exit;
}

$current_conditions_content = file_get_contents($current_conditions_file);
if ($current_conditions_content === false) {
    echo "Error: Unable to read current conditions data.";
    exit;
}

$current_conditions = json_decode($current_conditions_content, true);
if ($current_conditions === null) {
    echo "Error: JSON decoding error occurred.";
    exit;
}

// Check for alerts file
$alerts_file = '/var/www/html/current/alerts.txt';
$alert_message = '';
if (file_exists($alerts_file)) {
    $alert_message = file_get_contents($alerts_file);
}

// Extract the epoch time from the JSON data
$file_epoch_time = isset($current_conditions['dt']) ? (int)$current_conditions['dt'] : null;
$current_time = time();
$time_difference = $current_time - $file_epoch_time;
$is_data_stale = $time_difference > (35 * 60); // 35 minutes in seconds

// Extract current conditions data
$temp = isset($current_conditions['temp']) ? $current_conditions['temp'] : 'N/A';
$description = isset($current_conditions['weather']) ? $current_conditions['weather'] : 'N/A';
$humidity = isset($current_conditions['humidity']) ? $current_conditions['humidity'] : 'N/A';
$wind_speed = isset($current_conditions['wind_speed']) ? $current_conditions['wind_speed'] : 'N/A';
$wind_deg = isset($current_conditions['wind_deg']) ? $current_conditions['wind_deg'] : 'N/A';
$uvi = isset($current_conditions['uvi']) ? $current_conditions['uvi'] : 'N/A';
$pressure = isset($current_conditions['pressure']) ? $current_conditions['pressure'] : 'N/A';
$sunrise = isset($current_conditions['sunrise']) ? $current_conditions['sunrise'] : 'N/A';
$sunset = isset($current_conditions['sunset']) ? $current_conditions['sunset'] : 'N/A';
$weather_icon = isset($current_conditions['icon']) ? $current_conditions['icon'] : 'N/A';

function getUviClass($uvi) {
    if ($uvi < 3) return 'uvi-low';
    if ($uvi < 6) return 'uvi-moderate';
    if ($uvi < 8) return 'uvi-high';
    if ($uvi < 11) return 'uvi-very-high';
    return 'uvi-extreme';
}

$uvi_class = getUviClass($uvi);

// Moon phase image for the first paint. js/moon.js replaces it with the computed one within a second.
// img/moon/lit.json holds each image's measured lit fraction (tools/moon_images.py). Pick the image whose
// lit area matches the illumination for OWM's phase (0 new, 0.25 first q, 0.5 full, 0.75 last q, 1 new).
// Works for 0 and 1 (the old regex needed a decimal point).
function moonImageIndex($phase, $litFile) {
    $p = is_numeric($phase) ? fmod((float) $phase, 1.0) : 0.0;
    if ($p < 0) $p += 1.0;
    $t = json_decode((string) @file_get_contents($litFile), true);
    if (!is_array($t) || count($t['lit'] ?? []) !== 100) return ((int) round($p * 100)) % 100;   // no table: by phase
    $frac = (1 - cos(2 * M_PI * $p)) / 2;
    $waxing = $p > 0 && $p < 0.5;
    $best = 0;
    for ($i = 0; $i < 100; $i++) {
        if (!($i === 0 || $i === 50 || ($waxing ? $i < 50 : $i > 50))) continue;
        if (abs($t['lit'][$i] - $frac) < abs($t['lit'][$best] - $frac)) $best = $i;
    }
    return $best;
}
$moonPhaseImage = sprintf('img/moon/%02d.png',
    moonImageIndex(trim((string) @file_get_contents('current/moon-phase.txt')), __DIR__ . '/img/moon/lit.json'));


// Output HTML content
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Dashboard</title>
  <link rel="stylesheet" href="css/main.css?v=<?php echo @filemtime(__DIR__ . '/css/main.css'); ?>"><!-- ?v= busts the kiosk cache on deploy -->
  <link rel="icon" type="image/x-icon" href="img/favicon.ico">
  <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate">
  <meta http-equiv="refresh" content="21600"> <!-- 6 hours in seconds -->
</head>
<body>
  <div id="flare-frost" class="flare-layer flare-frost" aria-hidden="true"></div>
  <canvas id="flare-fx" class="flare-layer" aria-hidden="true"></canvas>
  <div class="shade"></div>
  <div class="dashboard">
    <div class="top-row">
      <!-- Left Column for weather information -->
      <div class="left-column">
      <div class="date">
      <?php
        date_default_timezone_set('America/Vancouver');
        echo date("D, M j, Y");
        echo holiday_markers(date('Y-m-d'));      // today's holiday marker(s), if any
      ?>
      </div>
        <div class="weather-container">
          <div class="sunny-side">
            <div class="temp"><?php $formatted_temp = number_format($temp, 1); echo $formatted_temp; ?>&deg;</div>
            <div>
              <table class="undertemp">
                <tr>
                  <td class="table-left">Humidity: <span id="humidity"><?php echo $humidity; ?></span>%</td>
                  <td class="table-right">UVI: <span id="uvi" class="<?php echo $uvi_class; ?>"><?php  $formatted_uvi = number_format($uvi, 1); echo $formatted_uvi; ?></span></td>
                </tr>
              </table>
            </div>
          </div>
          <div id="additional-info">
            <div class="mono" id="weather"><?php echo $description; ?></div>
            <table id="weathertab">
              <tr>
	        <td><span class="weathervane">c</span><br><span id="wind-speed" data-direction="<?php echo htmlspecialchars((string) $wind_deg); ?>"><?php /* km/h from current/windspd.txt: the same (1-decimal) m/s value the vane's wiggle and the JS refresh use, so the first paint never differs from them; currently.json as fallback */ $wspd = trim((string) @file_get_contents(__DIR__ . '/current/windspd.txt')); if (!is_numeric($wspd)) $wspd = $wind_speed; echo is_numeric($wspd) ? number_format((float) $wspd * 3.6, 0) : 'N/A'; ?></span> km/h</td>
              <tr/>
            </table>
          </div>
        </div>
      </div>

      <!-- Right column for forecast -->
      <div class="right-column">
        <div class="forecast-container">
          <?php $forecastSrc = is_file(__DIR__ . '/img/yr.svg') ? 'img/yr.svg' : 'img/forecast.svg'; // fallback only if yr.svg is missing ?>
          <object id="forecast-image" type="image/svg+xml" data="../<?php echo $forecastSrc; ?>" width="100%" height="auto"></object>
        </div>
      </div>
    </div>

    <!-- Clock Container -->
    <div class="clock-container">
      <div id="clock">
        <span id="hour"></span><span id="minute"></span><span class="second"></span>
      </div>
    </div>

    <!-- Other information container -->
    <div class="other-info-container">
      <div class="bottom-left">
        <div id="sun-container" style="display: block;">
          <svg id="orrery" height="280" width="300" viewbox="10 0 500 500">
            <defs>
              <mask id="dimmer">
                <rect x="0" y="0" width="500" height="250" fill="#ffffff" />
                <rect x="0" y="200" width="500" height="250" fill="#777777" />
              </mask>
            </defs>

            <circle id="arc" cx="250" cy="200" r="150" fill="none" stroke="lightblue" stroke-width="8" mask="url(#dimmer)"></circle>
            <circle id="sun" cx="250" cy="200" r="20" fill="orange"></circle>

            <line id="sunrise-line" x1="94" y1="201" x2="104" y2="201" style="stroke:black;stroke-width:1"></line>
            <line id="sunset-line" x1="396" y1="201" x2="404" y2="201" style="stroke:black;stroke-width:1"></line>

            <!-- Weather Icon dynamically added here -->
            <image id="weather-icon" xlink:href="img/weather/icon/<?php echo $weather_icon; ?>.svg" width="200" height="200" x="150" y="100" />

            <circle id="m_arc" cx="250" cy="200" r="110" fill="none" stroke="grey" stroke-width="6" mask="url(#dimmer)"></circle>
            <circle id="moon" cx="250" cy="200" r="15" fill="lightgrey"></circle>
            <!--<rect width="500" height="200" x="0" y="200" fill-opacity="0.5" fill="black" />-->
            <text id="sunrise-time" x="-10" y="210" fill="#777777" font-size="2vw" data-timestamp="<?php echo $sunrise; ?>"><?php echo date('H:i', $sunrise); ?></text>
            <text id="sunset-time" x="430" y="210" fill="#777777" font-size="2vw" data-timestamp="<?php echo $sunset; ?>"><?php echo date('H:i', $sunset); ?></text>
          </svg>
        </div>
      </div>
      <div class="bottom-center">
        <div class="seven-day">
          <?php
          // A day whose plusN.json is missing/unreadable/invalid keeps the same layout: day name + date from
          // today+N, a transparent placeholder where the icon goes, and "—" for the temperatures.
          function renderMissingDay($i) {
              $ts = strtotime("+$i day");
              echo "<div class='day-container day-missing' data-date='" . date('Y-m-d', $ts) . "'>";
              echo "<div id='dayname-plus$i' class='dayname'>" . date('D', $ts) . "</div>";
              echo "<div id='daydate-plus$i' class='daydate'>" . date('M j', $ts) . holiday_markers(date('Y-m-d', $ts)) . "</div>";
              echo "<div id='condition-plus$i' class='condition'><img src='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' width='32' height='32' alt=''></div>";
              echo "<div id='min-max-plus$i' class='min-max'>&mdash;</div>";
              echo "</div>";
          }
          // Iterate through each day div (plus1 to plus7)
          for ($i = 1; $i <= 7; $i++) {
              $jsonFile = "daily/plus$i.json"; // Adjust path as per your setup

              if (is_readable($jsonFile)) {
                  // Read JSON file
                  $jsonContents = @file_get_contents($jsonFile);
                  $data = json_decode($jsonContents, true);

                  if ($data && isset($data['dt'], $data['icon'], $data['min'], $data['max'])) {
                      // Extract data
                      $timestamp = $data['dt'];
                      $icon = $data['icon'];
                      $minTemp = intval($data['min']);
                      $maxTemp = intval($data['max']);

                      // Convert epoch to abbreviated day name, and the date under it (e.g. "Dec 14")
                      $dayOfWeek = date('D', $timestamp);
                      $dayDate = date('M j', $timestamp);

                      // Construct weather icon path
                      $iconPath = "img/weather/icon/$icon.svg"; // Adjust path as per your setup

                      // Output HTML
                      echo "<div class='day-container' data-date='" . date('Y-m-d', $timestamp) . "'>";   // main.js refresh checks it
                      echo "<div id='dayname-plus$i' class='dayname'>$dayOfWeek</div>";
                      echo "<div id='daydate-plus$i' class='daydate'>$dayDate" . holiday_markers(date('Y-m-d', $timestamp)) . "</div>";
                      echo "<div id='condition-plus$i' class='condition'><img src='$iconPath' width='32' height='32'></div>";
                      echo "<div id='min-max-plus$i' class='min-max'>$minTemp&deg; / $maxTemp&deg;</div>";
                      echo "</div>";
                  } else {
                      renderMissingDay($i);
                  }
              } else {
                  renderMissingDay($i);
              }
          }
          ?>
        </div>
      </div>
      <div class="bottom-right">
        <div id="moon-phase">
          <div class="moon-wrap">
            <img id="moon-phase-img" src="<?php echo $moonPhaseImage; ?>" alt="Moon Phase">
            <!-- waxing/waning chevron (js/moon.js); viewBox = phase image pixels -->
            <svg id="moon-chevron" viewBox="0 0 227 214" preserveAspectRatio="xMinYMin meet" aria-hidden="true">
              <polyline id="moon-chevron-line" class="chev" points="0,0 0,0 0,0" style="display:none"></polyline>
            </svg>
          </div>
        </div>
      </div>
    </div>
  </div>
  <div id="alert-container" class="alert-container">
    <pre><?php echo $alert_message; ?></pre>
  </div>
  <script src="js/vendor/suncalc.js?v=<?php echo @filemtime(__DIR__ . '/js/vendor/suncalc.js'); ?>"></script>
  <script src="js/moon.js?v=<?php echo @filemtime(__DIR__ . '/js/moon.js'); ?>"></script>
  <script src="js/main.js?v=<?php echo @filemtime(__DIR__ . '/js/main.js'); ?>"></script>
  <script src="js/flare.js?v=<?php echo @filemtime(__DIR__ . '/js/flare.js'); ?>"></script>
</body>
</html>
