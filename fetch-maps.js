const fs = require('fs');

// Bounding box covering all of New Hampshire (South, West, North, East)
const NH_BBOX = '42.69,-72.56,45.31,-70.60';

async function downloadNHTrailShapes() {
  console.log('Downloading real NH ski trail & lift GPS paths...');
  const apiUrl = new URL('/api/interpreter', 'https://overpass-api.de').href;

  const query = `
    [out:json][timeout:45];
    (
      way["piste:type"="downhill"](${NH_BBOX});
      way["aerialway"](${NH_BBOX});
    );
    out body;
    >;
    out skel qt;
  `;

  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'NHSkiTracker/1.0'
    },
    body: 'data=' + encodeURIComponent(query)
  });

  if (!response.ok) throw new Error(`Overpass API error: ${response.status}`);
  const data = await response.json();

  const nodes = {};
  data.elements.forEach(el => {
    if (el.type === 'node') nodes[el.id] = [el.lat, el.lon];
  });

  const features = [];
  data.elements.forEach(el => {
    if (el.type === 'way' && el.nodes && el.tags) {
      const coords = el.nodes.map(id => nodes[id]).filter(Boolean);
      if (coords.length < 2) return;

      const isLift = Boolean(el.tags.aerialway);
      const rawDiff = el.tags['piste:difficulty'] || '';
      let difficulty = 'inter';
      if (/novice|easy/i.test(rawDiff)) difficulty = 'easy';
      if (/advanced|expert|freeride/i.test(rawDiff)) difficulty = 'expert';

      features.push({
        name: el.tags.name || (isLift ? 'Chairlift' : 'Connector Trail'),
        type: isLift ? 'lift' : 'trail',
        difficulty,
        coords
      });
    }
  });

  fs.writeFileSync('./trail-shapes.json', JSON.stringify(features));
  console.log(`Saved ${features.length} real NH ski trails & lifts to trail-shapes.json!`);
}

downloadNHTrailShapes().catch(err => console.error('Failed:', err.message));
