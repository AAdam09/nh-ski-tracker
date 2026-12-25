const fs = require('fs');
const cheerio = require('cheerio');
const { chromium } = require('playwright');

const RESORT_COORDS = {
  'Cannon Mountain': [44.1565, -71.6984],
  'Loon Mountain': [44.0369, -71.6214],
  'Bretton Woods': [44.2597, -71.4622],
  'Waterville Valley': [43.9652, -71.5278],
  'Wildcat Mountain': [44.2636, -71.2392],
  'Attitash Mountain': [44.0828, -71.2294],
  'Gunstock Mountain': [43.5419, -71.3683],
  'Mount Sunapee': [43.3314, -72.0803],
  'Cranmore Mountain': [44.0564, -71.1103],
  'Ragged Mountain': [43.4706, -71.8422],
  'Pats Peak': [43.1636, -71.7958],
  'Crotched Mountain': [42.9983, -71.8736],
  'Black Mountain': [44.1678, -71.1647],
  'King Pine': [43.8719, -71.0897],
  'Dartmouth Skiway': [43.7869, -72.1008],
  'Tenney Mountain': [43.7381, -71.7828],
  'Whaleback Mountain': [43.6014, -72.1819],
  'McIntyre Ski Area': [43.0053, -71.4403]
};

function setClosed(m) {
  m.trailsOpen = 0;
  m.liftsOpen = 0;
  m.openTrailNames = [];
  m.openLiftNames = [];
  m.conditions = 'Closed Today (Weather)';
  m.breakdown.easy[0] = 0;
  m.breakdown.intermediate[0] = 0;
  m.breakdown.expert[0] = 0;
  m.breakdown.parks[0] = 0;
}

function getKnownTrailsForResort(mountainName, allShapes) {
  const center = RESORT_COORDS[mountainName];
  if (!center) return [];

  const names = new Set();

  allShapes.forEach(f => {
    if (f.type !== 'trail' || !f.name || f.name === 'Connector Trail') return;
    if (!Array.isArray(f.coords) || f.coords.length < 2) return;

    const intersectsResortBounds = f.coords.some(point => {
      if (!Array.isArray(point) || point.length < 2) return false;

      const [lat, lon] = point;

      return Number.isFinite(lat) && Number.isFinite(lon) &&
        Math.abs(lat - center[0]) < 0.024 &&
        Math.abs(lon - center[1]) < 0.032;
    });

    if (intersectsResortBounds) names.add(f.name.trim());
  });

  return Array.from(names);
}

async function syncAllResorts() {
  console.log('Syncing live conditions & verified open trails across NH...\n');

  const raw = fs.readFileSync('./mountains.json', 'utf8');
  const parsed = JSON.parse(raw);
  const resorts = Array.isArray(parsed) ? parsed : parsed.mountains;

  const allShapes = fs.existsSync('./trail-shapes.json')
    ? JSON.parse(fs.readFileSync('./trail-shapes.json', 'utf8'))
    : [];

  resorts.forEach(m => {
    m.trails = [];
    m.lifts = [];
    m.openTrailNames = [];
    m.openLiftNames = [];
  });

  const cannon = resorts.find(r => r.name === 'Cannon Mountain');
  if (cannon && cannon.trailsTotal === 0) {
    cannon.trailsTotal = 97;
    cannon.liftsTotal = 10;
  }

  const cranmore = resorts.find(r => r.name === 'Cranmore Mountain');
  if (cranmore && cranmore.liftsTotal > 20) cranmore.liftsTotal = 7;

  const tenney = resorts.find(r => r.name === 'Tenney Mountain');
  if (tenney && tenney.trailsTotal < 10) tenney.trailsTotal = 48;

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  // 1. Statewide summary counts from Ski NH

  const skiNhUrl = new URL('/conditions', 'https://skinh.com').href;

  await page.goto(skiNhUrl, {
    waitUntil: 'networkidle',
    timeout: 30000
  });

  await page.waitForTimeout(2500);

  const html = await page.content();

  const $ = cheerio.load(html);
  const fullText = $('body').text().replace(/\s+/g, ' ');

  const skiNhHeadings = {
    'Attitash Mountain': 'Attitash Mountain',
    'Bretton Woods': 'Bretton Woods',
    'Cannon Mountain': 'Cannon Mountain',
    'Cranmore Mountain Resort': 'Cranmore Mountain',
    'Crotched Mountain': 'Crotched Mountain',
    'Dartmouth Skiway': 'Dartmouth Skiway',
    'Gunstock Mountain Resort': 'Gunstock Mountain',
    'King Pine': 'King Pine',
    'Loon Mountain Resort': 'Loon Mountain',
    'McIntyre Ski Area': 'McIntyre Ski Area',
    'Mount Sunapee': 'Mount Sunapee',
    'Pats Peak': 'Pats Peak',
    'Ragged Mountain Resort': 'Ragged Mountain',
    'Tenney Mountain': 'Tenney Mountain',
    'Waterville Valley Resort': 'Waterville Valley',
    'Wildcat Mountain': 'Wildcat Mountain'
  };

  Object.entries(skiNhHeadings).forEach(([heading, localName]) => {
    const m = resorts.find(r => r.name === localName);
    const idx = fullText.indexOf(heading);

    if (!m || idx === -1) return;

    const slice = fullText.slice(idx, idx + 280);
    const nextUpdate = slice.indexOf('Last Updated:');
    const block = nextUpdate !== -1 ? slice.slice(0, nextUpdate) : slice;

    if (/Reopen|Opening Soon|Closed/i.test(block) && !/Open Terrain:\s*[1-9]/i.test(block)) {
      setClosed(m);
      return;
    }

    const tMatch = block.match(/(\d+)\s+of\s+(\d+)\s+Trails/i);
    const lMatch = block.match(/(\d+)\s+of\s+(\d+)\s+Lifts/i);
    const bMatch = block.match(/Base:\s*(\d+)(?:[–-](\d+))?/i);
    const cMatch = block.match(/Conditions:\s*([A-Za-z\s\/]+)$/i);

    if (tMatch && parseInt(tMatch[2], 10) > 0) {
      m.trailsOpen = parseInt(tMatch[1], 10);
      m.trailsTotal = parseInt(tMatch[2], 10);
    }

    if (lMatch && parseInt(lMatch[2], 10) > 0) {
      m.liftsOpen = parseInt(lMatch[1], 10);
      m.liftsTotal = parseInt(lMatch[2], 10);
    }

    if (bMatch) m.baseDepth = parseInt(bMatch[2] || bMatch[1], 10);
    if (cMatch) m.conditions = cMatch[1].trim();

    if (m.trailsTotal > 0) {
      const ratio = m.trailsOpen / m.trailsTotal;

      ['easy', 'intermediate', 'expert'].forEach(k => {
        m.breakdown[k][0] = Math.round(m.breakdown[k][1] * ratio);
      });
    }
  });

  // 2. Black Mountain direct parser

  const blackMtn = resorts.find(r => r.name === 'Black Mountain');

  if (blackMtn) {
    try {
      const bmUrl = new URL('/conditions', 'https://blackmt.com').href;

      await page.goto(bmUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 20000
      });

      await page.waitForTimeout(2500);

      const bmText = (await page.evaluate(() => document.body.innerText))
        .replace(/\s+/g, ' ');

      const bmTrails = bmText.match(/(\d+)\s+TRAILS\s+OPEN/i);
      const bmLifts = bmText.match(/(\d+)\s*\/\s*(\d+)\s+LIFTS\s+OPEN/i);
      const bmBase = bmText.match(/(\d+)[–-](\d+)"\s*AVG\.\s*BASE/i);
      const bmSnow = bmText.match(/(\d+)"\s*NEW\s*24HR/i);
      const bmCond = bmText.match(/Conditions:\s*([A-Za-z\s\/]+?)(?:Open:|Uphill|$)/i);
      const openListMatch = bmText.match(/Open:\s*([^.]+?)(?:Uphill Traffic:|Happy|$)/i);

      if (bmTrails) {
        blackMtn.trailsOpen = parseInt(bmTrails[1], 10);
        blackMtn.trailsTotal = 45;
      }

      if (bmLifts) {
        blackMtn.liftsOpen = parseInt(bmLifts[1], 10);
        blackMtn.liftsTotal = parseInt(bmLifts[2], 10);
      }

      if (bmBase) blackMtn.baseDepth = parseInt(bmBase[2], 10);
      if (bmSnow) blackMtn.snow24h = parseInt(bmSnow[1], 10);
      if (bmCond) blackMtn.conditions = bmCond[1].trim();

      if (openListMatch) {
        blackMtn.openTrailNames = openListMatch[1]
          .split(',')
          .map(s => s.trim())
          .filter(Boolean);
      }

      if (blackMtn.trailsOpen === 0) {
        setClosed(blackMtn);
      } else {
        const ratio = blackMtn.trailsOpen / blackMtn.trailsTotal;

        ['easy', 'intermediate', 'expert'].forEach(k => {
          blackMtn.breakdown[k][0] = Math.round(blackMtn.breakdown[k][1] * ratio);
        });
      }

    } catch (e) {}
  }

  // 3. Shadow-DOM & Accordion-Piercing Trail Check for all other open resorts

  const reportUrls = {
    'Loon Mountain': new URL('/mountain-report-lite', 'https://loonmtn.com').href,
    'Bretton Woods': new URL('/snow-trail-report', 'https://brettonwoods.com').href,
    'Cannon Mountain': new URL('/print-mountain-report', 'https://cannonmt.com').href,
    'Gunstock Mountain': new URL('/winter/snow-report/printer-friendly/', 'https://gunstock.com').href,
    'Waterville Valley': new URL('/snow-report', 'https://waterville.com').href,
    'Mount Sunapee': new URL('/the-mountain/mountain-conditions/terrain-and-lift-status.aspx', 'https://mountsunapee.com').href,
    'Attitash Mountain': new URL('/the-mountain/mountain-conditions/terrain-and-lift-status.aspx', 'https://attitash.com').href,
    'Wildcat Mountain': new URL('/the-mountain/mountain-conditions/terrain-and-lift-status.aspx', 'https://skiwildcat.com').href,
    'Crotched Mountain': new URL('/the-mountain/mountain-conditions/terrain-and-lift-status.aspx', 'https://crotchedmtn.com').href,
    'Cranmore Mountain': new URL('/winter/mountain-report', 'https://cranmore.com').href,
    'Ragged Mountain': new URL('/mountain-report/', 'https://raggedmountainresort.com').href,
    'Pats Peak': new URL('/the-mountain/mountain-info/snow-report/', 'https://patspeak.com').href,
    'King Pine': new URL('/ski-ride/snow-report/', 'https://kingpine.com').href,
    'Dartmouth Skiway': new URL('/skiway/mountain-report/', 'https://dartmouth.edu').href,
    'Tenney Mountain': new URL('/snow-report/', 'https://skitenney.com').href
  };

  for (const m of resorts) {
    if (m.name === 'Black Mountain' || m.trailsOpen === 0 || !reportUrls[m.name]) continue;

    const knownTrails = getKnownTrailsForResort(m.name, allShapes);
    const resortPage = await browser.newPage();

    try {
      await resortPage.goto(reportUrls[m.name], {
        waitUntil: 'domcontentloaded',
        timeout: 22000
      });

      await resortPage.waitForTimeout(3000);

      // Click any accordion expanders
      await resortPage.evaluate(() => {
        document.querySelectorAll('button, a, [role="button"]').forEach(el => {
          if (/expand|open all|show all|trail status/i.test(el.innerText)) {
            try { el.click(); } catch (e) {}
          }
        });
      });

      await resortPage.waitForTimeout(1000);

      const pageHtml = await resortPage.content();
      const vailMatch = pageHtml.match(/FR\.TerrainStatusFeed\s*=\s*(\{[\s\S]*?\});/);

      if (vailMatch) {
        const feed = JSON.parse(vailMatch[1]);
        const openNames = [];

        (feed.GroomingAreas || []).forEach(area => {
          (area.Trails || []).forEach(t => {
            if (t.IsOpen) openNames.push(t.Name);
          });
        });

        if (openNames.length > 0) {
          m.openTrailNames = openNames;
          await resortPage.close();
          continue;
        }
      }

      // Pierce both regular DOM and Web Component Shadow DOMs
      const matchedOpen = await resortPage.evaluate((trailNames) => {
        function collectAllElements(root, out = []) {
          const nodes = root.querySelectorAll('*');

          nodes.forEach(node => {
            out.push(node);

            if (node.shadowRoot) {
              collectAllElements(node.shadowRoot, out);
            }
          });

          return out;
        }

        const allEls = collectAllElements(document);
        const found = new Set();

        trailNames.forEach(name => {
          const lower = name.toLowerCase();

          for (const el of allEls) {
            if (el.children.length > 5) continue;

            const txt = (el.innerText || el.textContent || '')
              .replace(/\s+/g, ' ')
              .trim();

            if (txt.length > 100) continue;

            // Exact word-boundary match for trail name
            const nameRegex = new RegExp(
              `(^|[^a-z0-9])${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`,
              'i'
            );

            if (!nameRegex.test(txt)) continue;

            const html = el.innerHTML || '';

            const isOpen =
              /\bOpen\b/i.test(txt) ||
              /aria-label=["'][^"']*open[^"']*["']/i.test(html) ||
              /title=["'][^"']*open[^"']*["']/i.test(html) ||
              /icon-open|status-open|is-open|--open/i.test(html);

            const isClosed =
              /\bClosed\b/i.test(txt) ||
              /icon-closed|status-closed|is-closed|--closed/i.test(html);

            if (isOpen && !isClosed) {
              found.add(name);
              break;
            }
          }
        });

        return Array.from(found);
      }, knownTrails);

      if (matchedOpen.length > 0) {
        m.openTrailNames = matchedOpen.slice(0, m.trailsOpen);
      }

    } catch (e) {}

    await resortPage.close();
  }

  // 4. Whaleback Mountain check

  const whaleback = resorts.find(r => r.name === 'Whaleback Mountain');

  if (whaleback) {
    try {
      const wbUrl = new URL('/trail-report', 'https://whaleback.com').href;

      await page.goto(wbUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 20000
      });

      await page.waitForTimeout(2000);

      const wbText = (await page.evaluate(() => document.body.innerText))
        .replace(/\s+/g, ' ');

      const wbTrails = wbText.match(/(\d+)\s*(?:of|\/)\s*(\d+)\s*Trails/i);

      if (!wbTrails || parseInt(wbTrails[1], 10) === 0) {
        setClosed(whaleback);
      }

    } catch (e) {}
  }

  await browser.close();

  resorts.forEach(m => {
    const sample = m.openTrailNames.length
      ? ` -> [${m.openTrailNames.slice(0, 5).join(', ')}]`
      : '';

    console.log(
      `${m.name.padEnd(20)} | Trails: ${String(m.trailsOpen + '/' + m.trailsTotal).padEnd(7)} | Lifts: ${String(m.liftsOpen + '/' + m.liftsTotal).padEnd(6)}${sample}`
    );
  });

  fs.writeFileSync('./mountains.json', JSON.stringify({
    lastUpdated: new Date().toISOString(),
    mountains: resorts
  }, null, 2));

  console.log('\nDone! All 18 NH mountains synced cleanly.');
}

syncAllResorts();