<?php
/**
 * Fetch moisture data from ESP32-C6
 * Returns JSON with moisture percentage and status
 */

header('Content-Type: application/json');
header('Cache-Control: no-cache, must-revalidate');

// ESP32 IP address (update this after ESP32 connects to WiFi)
$cfg = require __DIR__ . '/config.local.php';  // NOT committed; see config.example.php
$esp32_ip = $cfg['esp32_ip'];
$esp32_url = "http://{$esp32_ip}/moisture";

$timeout = 5;  // seconds

// Initialize response
$response = [
    'percent' => null,
    'style' => 'alert',
    'timestamp' => time(),
    'error' => null
];

// Attempt to fetch from ESP32
$ch = curl_init();
curl_setopt($ch, CURLOPT_URL, $esp32_url);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_TIMEOUT, $timeout);
curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 3);

$result = curl_exec($ch);
$http_code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$curl_error = curl_error($ch);
curl_close($ch);

// Check if request was successful
if ($http_code == 200 && $result !== false) {
    $data = json_decode($result, true);
    
    if ($data && isset($data['moisture'])) {
        $percent = intval($data['moisture']);
        $response['percent'] = $percent;
        
        // Determine style based on moisture level
        if ($percent > 95) {
            $response['style'] = 'high';
        } elseif ($percent < 80) {
            $response['style'] = 'low';
        } else {
            $response['style'] = 'goldilocks';
        }
    } else {
        $response['error'] = 'Invalid data from sensor';
    }
} else {
    $response['error'] = "Cannot reach ESP32: " . ($curl_error ?: "HTTP $http_code");
}

echo json_encode($response);
