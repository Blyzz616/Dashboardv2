// ---- Weather alerts (current/alerts.txt, written by call.sh) ----
// Checked every 5 minutes. A new or changed alert shows for 60 s at once; an unchanged one again once an hour
// (as before); when the file is gone (alert over) the box hides at once.
let alertShown = '', alertShownAt = 0, alertHideTimer = null;
function hideAlert() {
  clearTimeout(alertHideTimer);
  document.getElementById('alert-container').style.display = 'none';
}
function displayAlert(message) {
  const alertContainer = document.getElementById('alert-container');
  alertContainer.innerHTML = message;
  alertContainer.style.display = 'block';
  clearTimeout(alertHideTimer);
  alertHideTimer = setTimeout(hideAlert, 60000); // Hide after 60 seconds
}

function updateForecastImage() {
  const forecastImage = document.getElementById('forecast-image');
  const yrSvg = '../img/yr.svg';
  const fallbackSvg = '../img/forecast.svg';

  // Try to fetch yr.svg first
  fetch(yrSvg, { method: 'HEAD' }) // HEAD is enough to check existence
    .then(response => {
      if (response.ok) {
        // File exists, use it
        forecastImage.setAttribute('data', yrSvg + `?t=${Date.now()}`); // cache-busting
      } else {
        // File does not exist, use fallback
        forecastImage.setAttribute('data', fallbackSvg + `?t=${Date.now()}`);
      }
    })
    .catch(() => {
      // Network error: keep whatever is shown now (fallback is only for a missing yr.svg)
    });
}

// The kiosk loads the page from loopback; php/layout-log.php accepts reports only from there (403 otherwise). Other
// browsers (desktop checks) send no reports and log no layout warnings: the layout targets the 1360x768 kiosk.
const IS_KIOSK = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(location.hostname);

// ---- Meteogram layout monitor (work item 2b) ----
// After every (re)load of the forecast <object> (each 5-min refresh sets a new data URL), measure its
// rendered box against its container and the rows around it, and POST it to php/layout-log.php
// (accepted from loopback only, i.e. this kiosk). Overflow is also written to the console.
function rectOf(el) {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
}

function reportForecastLayout(reason) {
  if (!IS_KIOSK) return;
  const obj = document.getElementById('forecast-image');
  if (!obj) return;
  const o = rectOf(obj);
  const c = rectOf(obj.closest('.forecast-container'));
  const row = rectOf(document.querySelector('.top-row'));
  const clock = rectOf(document.querySelector('.clock-container'));
  let svg = null, content = null;
  try {
    const root = obj.contentDocument && obj.contentDocument.documentElement;
    if (root) {
      svg = { width: root.getAttribute('width'), height: root.getAttribute('height'), viewBox: root.getAttribute('viewBox') };
      // Drawn content extents (user units) mapped to page px. The <object> box itself is always the SVG's
      // intrinsic 782x391 and its lower part is transparent, so only the drawn content tells real overflow.
      const bb = root.getBBox();
      const vb = root.viewBox && root.viewBox.baseVal && root.viewBox.baseVal.width ? root.viewBox.baseVal : null;
      const uw = vb ? vb.width : parseFloat(svg.width) || o.w, uh = vb ? vb.height : parseFloat(svg.height) || o.h;
      const sx = o.w / uw, sy = o.h / uh, ox = vb ? vb.x : 0, oy = vb ? vb.y : 0;
      content = { x: Math.round(o.x + (bb.x - ox) * sx), y: Math.round(o.y + (bb.y - oy) * sy),
                  w: Math.round(bb.width * sx), h: Math.round(bb.height * sy) };
    }
  } catch (e) { /* not loaded yet / not same-origin */ }
  const vw = window.innerWidth, vh = window.innerHeight, tol = 1;
  const flags = (b) => b ? {
    wider_than_container: !!(c && b.x + b.w > c.x + c.w + tol),
    taller_than_row: !!(row && b.y + b.h > row.y + row.h + tol),
    overlaps_clock: !!(clock && b.y + b.h > clock.y + tol),
    off_screen: b.x < -tol || b.y < -tol || b.x + b.w > vw + tol || b.y + b.h > vh + tol,
  } : null;
  const rec = {
    reason, src: (obj.getAttribute('data') || '').replace(/\?.*$/, ''),
    viewport: { w: vw, h: vh, dpr: window.devicePixelRatio },
    object: o, content, container: c, column: rectOf(obj.closest('.right-column')), top_row: row, clock, svg,
    overflow: flags(o),                 // <object> box (always overflows: transparent padding, informational)
    content_overflow: flags(content),   // drawn meteogram: this is the one that matters
  };
  if (rec.content_overflow && Object.values(rec.content_overflow).some(Boolean)) console.warn('Meteogram content overflow', rec);
  const body = JSON.stringify(rec);
  const sent = navigator.sendBeacon && navigator.sendBeacon('../php/layout-log.php', new Blob([body], { type: 'application/json' }));
  if (!sent) fetch('../php/layout-log.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => {});
}

function initForecastLayoutMonitor() {
  const obj = document.getElementById('forecast-image');
  if (!obj) return;
  obj.addEventListener('load', () => {
    reportForecastLayout('load');
    setTimeout(() => reportForecastLayout('load+3s'), 3000);   // web fonts inside the SVG can resize text later
  });
  setTimeout(() => reportForecastLayout('init+5s'), 5000);     // in case the first load fired before we listened
  setInterval(() => reportForecastLayout('periodic'), 300000);
  let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => reportForecastLayout('resize'), 500); });
}

//function updateForecastImage() {
//  const forecastImage = document.getElementById('forecast-image');
//  const newData = `../img/yr.svg`; // Cache-busting by appending the current timestamp
//  forecastImage.setAttribute('data', newData);
//}

// Function to fetch alerts from server
function fetchAlerts() {
  fetch('../current/alerts.txt', { cache: 'no-store' })
    .then(response => {
      if (!response.ok) {
        if (response.status !== 404) { // Check if it's not a "Not Found" error
          throw new Error('Network response was not ok');
        }
        // If it's a 404 error (Not Found), just return an empty string
        return '';
      }
      return response.text();
    })
    .then(alertMessage => {
      const msg = alertMessage.trim(), now = Date.now();
      if (!msg) { if (alertShown) { hideAlert(); alertShown = ''; } return; }
      if (msg !== alertShown || now - alertShownAt >= 3600000) {
        displayAlert(msg); alertShown = msg; alertShownAt = now;
      }
    })
    .catch(error => {
      // Only log the error if it's not a 404 error
      if (error.message !== 'Network response was not ok') {
        console.error('Error fetching alerts:', error);
      }
    });
}

// Function to update weather description with "split-flap" effect
function splitFlapEffect(newDescription) {
  const weatherElement = document.getElementById('weather');
  const totalTime = 2600; // Total effect duration in milliseconds
  const characterUpdateInterval = 50; // Time in milliseconds to update characters
  const stepInterval = 200; // Time in milliseconds to update each character

  let currentIndex = 0;
  const descriptionLength = newDescription.length;

  function getRandomChar() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return chars.charAt(Math.floor(Math.random() * chars.length));
  }

  function updateDescription() {
    let displayText = '';

    // Generate random characters, but keep spaces as is
    for (let i = 0; i < descriptionLength; i++) {
      if (newDescription[i] === ' ') {
        displayText += ' '; // Maintain spaces
      } else if (i < currentIndex) {
        displayText += newDescription[i]; // Use correct character once its time has passed
      } else {
        displayText += getRandomChar(); // Randomize character
      }
    }

    weatherElement.textContent = displayText;

    if (currentIndex < descriptionLength) {
      setTimeout(updateDescription, characterUpdateInterval);
    }
  }

  function finalizeDescription() {
    weatherElement.textContent = newDescription;
  }

  // Start the effect
  updateDescription();

  // Set intervals to update each character to the correct one
  const effectIntervals = [];
  for (let i = 0; i < descriptionLength; i++) {
    if (newDescription[i] !== ' ') {
      effectIntervals.push(setTimeout(() => {
        currentIndex = i + 1;
        if (currentIndex === descriptionLength) {
          finalizeDescription();
        }
      }, (i + 1) * stepInterval));
    }
  }

  // Clear intervals after total effect duration
  setTimeout(() => {
    effectIntervals.forEach(clearTimeout);
    finalizeDescription();
  }, totalTime + descriptionLength * stepInterval); // Adjusted to account for longer texts
}

// Initial alert check
fetchAlerts();

// Check every 5 minutes, like the other data (call.sh runs every 5 min)
setInterval(fetchAlerts, 300000);

// ---- 7-day forecast refresh ----
// PHP paints the row; every 5 min the icon and min/max of each day are refreshed from daily/plusN.json. Day
// names, dates and holiday markers stay until the 00:06 reload. A file whose day isn't the one shown in that slot
// (data-date; e.g. between midnight and the reload) is not applied; an invalid/missing file keeps what's shown.
// Temperatures are cut to whole degrees like PHP's intval().
function localYmd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function renderForecastDay(i, d) {
  const cond = document.getElementById(`condition-plus${i}`), mm = document.getElementById(`min-max-plus${i}`);
  const day = cond && cond.closest('.day-container');
  if (!day || !mm || !d || typeof d.dt !== 'number' || !/^\d\d[dn]$/.test(String(d.icon))
      || !Number.isFinite(d.min) || !Number.isFinite(d.max)) return;
  if (day.dataset.date && localYmd(new Date(d.dt * 1000)) !== day.dataset.date) return;
  const img = cond.querySelector('img'), src = `img/weather/icon/${d.icon}.svg`;
  if (img && img.getAttribute('src') !== src) { img.setAttribute('src', src); img.setAttribute('alt', ''); }
  const text = `${Math.trunc(d.min)}\u00b0 / ${Math.trunc(d.max)}\u00b0`;
  if (mm.textContent !== text) mm.textContent = text;
  day.classList.remove('day-missing');
}
function updateSevenDay() {
  for (let i = 1; i <= 7; i++) {
    fetch(`../daily/plus${i}.json`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => renderForecastDay(i, d))
      .catch(() => {});                                   // keep what's shown
  }
}

function updateWindDirection() {
  Promise.all([
    fetch('../current/winddeg.txt').then(response => response.text()),
    fetch('../current/windspd.txt').then(response => response.text())
  ])
    .then(([directionText, speedText]) => {
      const windDirection = parseFloat(directionText.trim());
      const windSpeed = parseFloat(speedText.trim());

      // Check if windDirection and windSpeed are valid
      if (isNaN(windDirection)) {
        console.error('Invalid wind direction value:', windDirection);
        return;
      }

      if (isNaN(windSpeed)) {
        console.error('Invalid wind speed value:', windSpeed);
        return;
      }

      // Keep the km/h text in step with the vane (same m/s value that drives the wiggle below).
      // Same rounding as the PHP first paint: number_format(m/s * 3.6, 0).
      const speedEl = document.getElementById('wind-speed');
      if (speedEl) {
        speedEl.textContent = Math.round(windSpeed * 3.6).toString();
        speedEl.setAttribute('data-direction', String(windDirection));
      }

      // Calculate the rotation angle (wind direction)
      const rotation = windDirection % 360; // Ensure the rotation is within 0 to 359 degrees

      // Calculate the oscillation duration based on wind speed
      // Lower duration means faster oscillation
      const minDuration = 0.5; // Minimum duration for the fastest oscillation
      const maxDuration = 2;   // Maximum duration for the slowest oscillation
      const oscillationDuration = Math.max(minDuration, maxDuration - windSpeed * 0.1); // Cap duration to avoid too fast

      // Log the values for debugging
      //console.log('Wind direction:', windDirection);
      //console.log('Calculated rotation:', rotation);
      //console.log('Wind speed:', windSpeed);
      //console.log('Oscillation duration:', oscillationDuration);

      const weathervane = document.querySelector('.weathervane');
      if (weathervane) {

        // Step 0: Stop any oscillation before changing direction
        weathervane.classList.remove('oscillating');
        weathervane.style.transition = 'none';

        // Step 1: Initial movement to the wind direction
        weathervane.style.transition = 'transform 1s cubic-bezier(0.7, 0, 0.8, 1)';
        weathervane.style.transform = `rotate(${rotation}deg)`;

        // Step 2: Transition to start oscillation position
        setTimeout(() => {
          const oscillationStart = rotation - 2; // Adjust the start point of oscillation
          weathervane.style.transition = 'transform 1s ease';
          weathervane.style.transform = `rotate(${oscillationStart}deg)`;

          // Step 3: Apply oscillation
          setTimeout(() => {
            weathervane.style.transition = 'none'; // Disable transition for smooth oscillation
            weathervane.style.setProperty('--rotation-angle', `${rotation}deg`); // define the base angle
            weathervane.style.setProperty('--oscillation-duration', `${oscillationDuration}s`);

          // Restart the animation cleanly (if it was already oscillating)
          weathervane.classList.remove('oscillating');
          void weathervane.offsetWidth; // Force reflow
          weathervane.classList.add('oscillating');
          }, 1000); // Delay for the transition to the start of oscillation
        }, 1000); // Delay for the initial wind direction transition
      } else {
        console.error('No element with class .weathervane found.');
      }
    })
    .catch(error => {
      console.error('Error fetching wind data:', error);
    });
}

// Call the function to update wind direction and speed
updateWindDirection();

function updateClock() {
  const now = new Date();
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');

  document.getElementById('hour').textContent = `${hours}:`;
  document.getElementById('minute').textContent = `${minutes}:`;
  const secondElement = document.querySelector('.second');
  secondElement.textContent = `${seconds}`;

  // Toggle the 'gone' class to start the opacity animation
  secondElement.classList.remove('gone');
  void secondElement.offsetWidth; // Trigger reflow to restart animation
  secondElement.classList.add('gone');
}

function updateSunPosition(sunrise, sunset) {
  const sun = document.getElementById('sun');
  const now = new Date().getTime();
  const sunriseTime = new Date(sunrise).getTime();
  const sunsetTime = new Date(sunset).getTime();
  const dayDuration = sunsetTime - sunriseTime;
  const elapsedTime = now - sunriseTime;

  let x, y;

  if (now >= sunriseTime && now <= sunsetTime) {
    const z = (elapsedTime / dayDuration) * 100;
    x = 250 - 150 * Math.cos(Math.PI * z / 100);
    y = 200 - 150 * Math.sin(Math.PI * z / 100);
  } else if (now > sunsetTime) {
    const totalTime = (new Date().setHours(23, 59, 59, 999) - sunsetTime) / (1000 * 60); // Minutes
    const currentTime = (now - sunsetTime) / (1000 * 60); // Minutes
    const z = (currentTime / totalTime) * 100;
    x = 250 - 150 * Math.cos(Math.PI * (100 + (z / 2)) / 100);
    y = 200 - 150 * Math.sin(Math.PI * (100 + (z / 2)) / 100);
  } else {
    const totalTime = (sunriseTime - new Date().setHours(0, 0, 0, 0)) / (1000 * 60); // Minutes
    const currentTime = (now - new Date().setHours(0, 0, 0, 0)) / (1000 * 60); // Minutes
    const z = (currentTime / totalTime) * 100;
    x = 250 - 150 * Math.cos(Math.PI * (150 + (z / 2)) / 100);
    y = 200 - 150 * Math.sin(Math.PI * (150 + (z / 2)) / 100);
  }
  sun.setAttribute('cx', x);
  sun.setAttribute('cy', y);
}

function updateMoonPosition(moonrise, moonset) {
  const moon = document.getElementById('moon');
  const now = new Date().getTime();
  const moonriseTime = new Date(moonrise).getTime();
  const moonsetTime = new Date(moonset).getTime();
  const nightDuration = moonsetTime - moonriseTime;
  const elapsedTime = now - moonriseTime;

  let x, y;

  if (now >= moonriseTime && now <= moonsetTime) {
    const z = (elapsedTime / nightDuration) * 100;
    x = 250 - 110 * Math.cos(Math.PI * z / 100);
    y = 200 - 110 * Math.sin(Math.PI * z / 100);
  } else if (now > moonsetTime) {
    const totalTime = (new Date().setHours(23, 59, 59, 999) - moonsetTime) / (1000 * 60); // Minutes
    const currentTime = (now - moonsetTime) / (1000 * 60); // Minutes
    const z = (currentTime / totalTime) * 100;
    x = 250 - 110 * Math.cos(Math.PI * (100 + (z / 2)) / 100);
    y = 200 - 110 * Math.sin(Math.PI * (100 + (z / 2)) / 100);
  } else {
    const totalTime = (moonriseTime - new Date().setHours(0, 0, 0, 0)) / (1000 * 60); // Minutes
    const currentTime = (now - new Date().setHours(0, 0, 0, 0)) / (1000 * 60); // Minutes
    const z = (currentTime / totalTime) * 100;
    x = 250 - 110 * Math.cos(Math.PI * (150 + (z / 2)) / 100);
    y = 200 - 110 * Math.sin(Math.PI * (150 + (z / 2)) / 100);
  }
  moon.setAttribute('cx', x);
  moon.setAttribute('cy', y);
}

// ---- Moon (work item 3) ----
// js/moon.js computes the moon's real altitude, its rise/set and illumination for this location (lat/lon from
// json/full.json) and maps it onto the orrery arc. updateMoonPosition() above (OWM moonrise/moonset) is only
// used if that fails.
let moonCtx = null;   // { lat, lon, table }

function updateMoonFallbackOWM() {
  Promise.all([fetch('../current/moonup.txt').then(r => r.text()), fetch('../current/moondn.txt').then(r => r.text())])
    .then(([up, dn]) => updateMoonPosition(new Date(parseInt(up, 10) * 1000), new Date(parseInt(dn, 10) * 1000)))
    .catch(err => console.error('Moon fallback failed:', err));
}

function renderMoon() {
  try {
    if (!moonCtx || !window.DashMoon || !window.SunCalc) throw new Error('moon model unavailable');
    const s = window.DashMoon.state(new Date(), moonCtx.lat, moonCtx.lon, moonCtx.table);
    const moon = document.getElementById('moon');
    moon.setAttribute('cx', s.arc.x.toFixed(1));
    moon.setAttribute('cy', s.arc.y.toFixed(1));
    if (s.image !== null) {
      const img = document.getElementById('moon-phase-img');
      const src = `img/moon/${String(s.image).padStart(2, '0')}.png`;
      if (img && img.getAttribute('src') !== src) img.setAttribute('src', src);
    }
    const chev = document.getElementById('moon-chevron-line');
    if (chev) {
      const c = s.chevron;
      if (c && c.visible) {
        chev.setAttribute('points', c.points.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '));
        chev.setAttribute('class', 'chev ' + c.tone);
        chev.style.display = '';
      } else {
        chev.style.display = 'none';
      }
    }
    window.dashMoonState = s;   // for debugging
  } catch (e) {
    console.warn('Moon model failed, falling back to OWM rise/set:', e);
    updateMoonFallbackOWM();
  }
}

function initMoon() {
  Promise.all([
    fetch('../json/full.json').then(r => r.json()),
    fetch('../img/moon/lit.json').then(r => r.json()).catch(() => null),
  ])
    .then(([full, table]) => {
      if (typeof full.lat === 'number' && typeof full.lon === 'number') {
        moonCtx = { lat: full.lat, lon: full.lon, table: table && Array.isArray(table.lit) && table.lit.length === 100 ? table : null };
      }
    })
    .catch(err => console.warn('Moon init:', err))
    .finally(() => { renderMoon(); setInterval(renderMoon, 60000); });
}

// ---- Current conditions ----
// PHP renders the first paint; this refreshes every current-conditions field from the same file
// (json/currently.json) every 5 min: temperature, humidity, UVI (value + colour), description, icon, sun times.
// Wind (text + vane) is updateWindDirection(). A missing/invalid field keeps what is on screen.
let sunTimes = null;          // { rise, set } in ms
let conditionsRuns = 0;
const FLAP_EVERY = 3;         // split-flap the description when it changes, and on every 3rd run (15 min) anyway

// Same output as PHP's number_format(v, 1): halves round away from zero, no "-0.0"
function fixed1(v) {
  const n = Math.round(Math.abs(v) * 10 + 1e-9) / 10;
  return (v < 0 && n > 0 ? '-' : '') + n.toFixed(1);
}

// Same limits as getUviClass() in index.php
function uviClass(uvi) {
  if (uvi < 3) return 'uvi-low';
  if (uvi < 6) return 'uvi-moderate';
  if (uvi < 8) return 'uvi-high';
  if (uvi < 11) return 'uvi-very-high';
  return 'uvi-extreme';
}

function setSunTimes(riseSec, setSec) {
  if (!(riseSec > 0 && setSec > riseSec)) return;
  sunTimes = { rise: riseSec * 1000, set: setSec * 1000 };
  for (const [id, sec] of [['sunrise-time', riseSec], ['sunset-time', setSec]]) {
    const el = document.getElementById(id);
    el.setAttribute('data-timestamp', String(sec));
    el.textContent = new Date(sec * 1000).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Vancouver' });
  }
  updateSunPosition(sunTimes.rise, sunTimes.set);
}

function renderCurrentConditions(c) {
  if (Number.isFinite(c.temp)) document.querySelector('.temp').textContent = `${fixed1(c.temp)}°`;
  if (Number.isFinite(c.humidity)) document.getElementById('humidity').textContent = String(c.humidity);
  if (Number.isFinite(c.uvi)) {
    const uvi = document.getElementById('uvi');
    uvi.textContent = fixed1(c.uvi);
    uvi.className = uviClass(c.uvi);
  }
  if (/^\d\d[dn]$/.test(c.icon)) {
    const icon = document.getElementById('weather-icon'), href = `img/weather/icon/${c.icon}.svg`;
    const XLINK = 'http://www.w3.org/1999/xlink';
    if (icon.getAttributeNS(XLINK, 'href') !== href) icon.setAttributeNS(XLINK, 'xlink:href', href);
  }
  const description = typeof c.weather === 'string' ? c.weather.trim() : '';
  if (description) {
    const changed = document.getElementById('weather').textContent.trim() !== description;
    if (changed || conditionsRuns % FLAP_EVERY === 0) splitFlapEffect(description);
  }
  setSunTimes(c.sunrise, c.sunset);
  conditionsRuns++;
}

function updateCurrentConditions() {
  fetch('../json/currently.json', { cache: 'no-store' })
    .then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then(renderCurrentConditions)
    .catch(error => console.error('Error updating current conditions:', error));
}

function updateNightShade() {
  const shade = document.querySelector('.shade');
  if (!shade) return;

  const now = new Date();
  const hour = now.getHours();

  // Disable shade ONLY on Dec 31 between 22:00–23:59
  const isDec31 = now.getMonth() === 11 && now.getDate() === 31;
  const isBlockedTime = isDec31 && hour >= 21;

  if (isBlockedTime) {
    shade.style.display = 'none';
    shade.style.opacity = '0';
    return;
  }

  const isNight = hour >= 22 || hour < 6; // 10 PM to 6 AM

  if (isNight) {
    shade.style.display = 'block';
    shade.style.opacity = '1';
  } else {
    shade.style.opacity = '0';
    setTimeout(() => shade.style.display = 'none', 1000);
  }
}

// ---- Midnight reload ----
// The date header, holiday markers and forecast day names are rendered by PHP, so reload the page shortly after
// local midnight (00:06: the 00:00/00:05 call.sh runs have published the new day's forecast by then).
function msUntilNextReload(now) {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 6, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next - now;
}

function scheduleMidnightReload() {
  setTimeout(() => window.location.reload(), msUntilNextReload(new Date()));
}

// ---- Kiosk heartbeat (watchdog) ----
// Every 60 s, from inside an animation frame, POST {"reason":"heartbeat"} to php/layout-log.php (loopback only; it
// rewrites /var/lib/dashboard/heartbeat.json). ~/bin/dashboard-watchdog restarts Firefox if none arrives for 3 min.
// The animation frame is the point: on 2026-12-26 a GPU hang froze the screen while the page's plain timers kept
// running, so a timer-only heartbeat would have looked healthy. A crashed tab sends nothing at all.
// A hidden tab gets no animation frames (only during manual test tabs), so it sends a plain heartbeat instead.
// It also carries flare.js's frame-rate state ({fps, throttled, off}), kept in heartbeat.json, to show the kiosk never
// throttles. Sent from the kiosk only (IS_KIOSK).
function sendHeartbeat(how) {
  if (!IS_KIOSK) return;
  const fl = window.DashFlare && window.DashFlare.status ? window.DashFlare.status() : null;   // fps / throttle state
  const body = JSON.stringify({ reason: 'heartbeat', how, flare: fl });
  const sent = navigator.sendBeacon && navigator.sendBeacon('../php/layout-log.php', new Blob([body], { type: 'application/json' }));
  if (!sent) fetch('../php/layout-log.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => {});
}
function heartbeat() {
  if (document.hidden) sendHeartbeat('hidden');
  else requestAnimationFrame(() => sendHeartbeat('frame'));
}

document.addEventListener('DOMContentLoaded', () => {
  heartbeat();
  setInterval(heartbeat, 60000);

  updateClock();
  setInterval(updateClock, 1000);
  scheduleMidnightReload();

  // Apply night shade immediately
  updateNightShade();

  // Recheck every 5 minutes in case of time change
  setInterval(updateNightShade, 300000);

  // Sun times from the PHP-rendered HTML; updateCurrentConditions() refreshes them. Sun position every minute.
  setSunTimes(parseInt(document.getElementById('sunrise-time').getAttribute('data-timestamp'), 10),
              parseInt(document.getElementById('sunset-time').getAttribute('data-timestamp'), 10));
  setInterval(() => { if (sunTimes) updateSunPosition(sunTimes.rise, sunTimes.set); }, 60000);

  // Moon position + phase image, computed in the browser every minute (OWM rise/set only as fallback)
  initMoon();

  // Current conditions initially and every 5 minutes (the call.sh cycle)
  updateCurrentConditions();
  setInterval(updateCurrentConditions, 300000);

  // 7-day forecast icons + min/max (PHP painted them; refresh on the same 5-min cycle)
  setInterval(updateSevenDay, 300000);

  // Update the forecast image every 5 minutes
  setInterval(updateForecastImage, 300000); // 300000 milliseconds = 5 minutes
  initForecastLayoutMonitor();

  // Wind text + vane every 5 minutes as well
  setInterval(updateWindDirection, 300000);

  updateWindDirection();


});
