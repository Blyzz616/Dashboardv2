<?php
// Copy to config.local.php (same directory) and fill in. config.local.php is gitignored.
// It only returns an array, so requesting it over HTTP outputs nothing.
// Recommended: chown root:www-data; chmod 640.
return [
    // MariaDB (database.php -> table `citrine`)
    'db_host'  => '',
    'db_user'  => '',
    'db_pass'  => '',
    'db_name'  => '',
    // ESP32-C6 moisture sensor (moisture.php)
    'esp32_ip' => '',
];
