const byId = id => document.getElementById(id);
const api = document.body.dataset.api || '';
const camera = byId('camera'), live = byId('live');
let streaming = false;
const liveDetails = new Map();
const drop = byId('drop'), file = byId('file'), preview = byId('preview');
const statusEl = byId('status'), matches = byId('matches'), model = byId('model');
const examples = document.querySelectorAll('.thumbs button');
const gallery = JSON.parse(byId('galleryData')?.textContent || '[]');
const profiles = JSON.parse(byId('speciesData').textContent);
const agreement = byId('agreement');
const search = byId('search');
const guide = byId('guide');
let current = null, requestId = 0, objectUrl = null;
const removeButton = byId('remove');
let controller;

function resetPhoto() {
  streaming = false;
  liveDetails.clear();
  camera.srcObject?.getTracks().forEach(track => track.stop());
  camera.srcObject = null;
  camera.hidden = true;
  live.querySelector('span').textContent = 'Start camera';
  live.setAttribute('aria-pressed', 'false');
  ++requestId;
  controller?.abort();
  current = null;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  preview.removeAttribute('src');
  preview.alt = '';
  file.value = '';
  byId('source').textContent = '';
  removeButton.hidden = true;
  examples.forEach(button => button.setAttribute('aria-pressed', 'false'));
  message('');
}

removeButton.onclick = () => {
  resetPhoto();
  byId('browse').focus();
};

function message(text, error=false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', error);
  matches.replaceChildren();
  agreement.textContent = '';
}

function create(tag, cls, text='') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}

function foodStatus(species, interactive=true) {
  const status = profiles[species]?.status || 'Unknown';
  const type = status === 'Poisonous' || status === 'Avoid' ? 'danger' :
               status === 'Edible species' ? 'culinary' :
               status.toLowerCase().includes('inedible') ? 'inedible' : 'uncertain';
  const chip = create(interactive ? 'button' : 'span', 'food ' + type, status);
  if (interactive) {
    chip.type = 'button';
    chip.title = 'Open the species reference for ' + species;
    chip.setAttribute('aria-label', status + '. Open reference for ' + species);
    chip.onclick = () => openGuide(species);
  }
  return chip;
}

function renderProfiles() {
  const query = search.value.trim().toLowerCase();
  const list = byId('profiles');
  list.replaceChildren();
  for (const [species, item] of Object.entries(profiles)) {
    const byName = [species, item.common].some(value => value.toLowerCase().includes(query));
    const byStatus = item.status.toLowerCase().split(' ').some(word => word.startsWith(query))
                     || item.status.toLowerCase().startsWith(query);
    if (!byName && !byStatus) continue;
    const article = create('article', 'profile');
    const line = create('div', 'result');
    line.append(create('h3', '', item.common), foodStatus(species, false));
    const link = create('a', '', item.source + ' ↗');
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    article.append(line, create('em', 'latin', species), create('p', '', item.note), link);
    list.append(article);
  }
  if (!list.children.length) list.append(create('p', 'hint', 'No matches. Try a common or scientific name.'));
  list.scrollTop = 0;
}

function openGuide(term='') {
  search.value = term;
  renderProfiles();
  guide.showModal();
  search.focus();
  search.select();
}
search.oninput = renderProfiles;
byId('guideBtn').onclick = () => openGuide();
byId('closeGuide').onclick = () => guide.close();
guide.onclick = e => { if (e.target === guide && !guide.matches(':hover')) guide.close(); };

function showResult({species, score}, main) {
  const row = document.createElement('li');
  const title = document.createElement('div');
  title.className = 'result';
  const name = create('span', 'taxon');
  name.append(create('strong', '', profiles[species]?.common || species), create('em', 'latin', species));
  const pct = score * 100;
  title.append(name, create('span', 'percent', pct < .1 ? '<0.1%' : pct.toFixed(1) + '%'));
  const meter = document.createElement('div');
  meter.className = 'meter';
  const bar = document.createElement('div');
  bar.style.width = pct + '%';
  meter.append(bar);
  row.className = main ? 'primary' : 'secondary';
  row.append(title, meter, foodStatus(species));
  return row;
}

function renderModels(data) {
  const results = data.results || [data];
  if (results.length > 1) {
    const same = new Set(results.map(item => item.predictions[0].species)).size === 1;
    agreement.textContent = same ? 'Models agree' : 'Models differ';
    agreement.className = same ? 'agree' : 'differ';
  }
  for (const item of results) {
    const panel = create('article', 'prediction');
    const label = [...model.options].find(o => o.value === item.model).textContent;
    panel.append(create('h3', 'engineName', label));
    const first = create('ol', 'first');
    first.append(showResult(item.predictions[0], true));
    panel.append(first);
    const more = create('details', 'alternatives');
    const summary = create('summary', '', 'Other matches');
    const rest = create('ol', 'other');
    rest.start = 2;
    for (const prediction of item.predictions.slice(1)) rest.append(showResult(prediction, false));
    more.append(summary,rest);
    more.open = liveDetails.get(item.model) ?? (results.length === 1);
    more.ontoggle = () => { if (streaming && more.isConnected) liveDetails.set(item.model, more.open); };
    panel.append(more);
    matches.append(panel);
  }
}

function requestPrediction(photo, selected, signal) {
  if (api) return fetch(api + '/predict?model=' + encodeURIComponent(selected), {
    method:'POST', body:photo, signal
  });
  const data = new FormData();
  data.append('photo', photo, 'photo');
  data.append('model', selected);
  return fetch('/predict', {method:'POST', body:data, signal});
}

async function analyze(photo, index=null, results=new Map()) {
  // Keep the preview decoded when switching classifiers.
  const switching = current && current.results === results;
  if (switching) controller?.abort();
  else resetPhoto();
  const id = ++requestId;
  controller = new AbortController();
  removeButton.hidden = false;
  message('Analyzing photo…');
  try {
    if (photo && photo.size > 12 * 1024 * 1024) throw Error('Choose a photo smaller than 12 MB.');
    if (photo && !['image/jpeg','image/png','image/webp'].includes(photo.type)) {
      throw Error('Choose a JPEG, PNG or WebP photo.');
    }
    current = {photo, index, results};
    if (!switching && photo) objectUrl = URL.createObjectURL(photo);
    if (!switching) preview.src = objectUrl || examples[index].querySelector('img').src;
    preview.alt = index === null ? 'Uploaded photo' : 'Example mushroom';
    byId('source').textContent = index === null ? 'Your photo' : 'Example 0' + (index + 1);
    examples.forEach((b,i) => b.setAttribute('aria-pressed', String(i === index)));
    const selected = model.value;
    if (index !== null && gallery[index]) {
      results.set('all', gallery[index]);
      for (const item of gallery[index].results) results.set(item.model, item);
    }
    if (results.has(selected)) {
      message('');
      renderModels(results.get(selected));
      return;
    }
    // Older local servers only accept multipart photos. Use the browser's
    // cached gallery image when precomputed scores are unavailable.
    if (!photo) {
      const image = await fetch(preview.src, {signal:controller.signal});
      if (!image.ok) throw Error('Example photo unavailable.');
      photo = await image.blob();
      if (id !== requestId) return;
    }
    if (api && photo.size > 1024 * 1024 && window.createImageBitmap) {
      const image = await createImageBitmap(photo);
      try {
        if (image.width * image.height > 20000000) throw Error('Please use an image under 20 megapixels.');
        if (Math.max(image.width, image.height) > 1024) photo = await frame(image, 1024);
      } finally { image.close(); }
      if (id !== requestId) return;
    }
    const signal = controller.signal;
    const waitNotice = setTimeout(async () => {
      if (api) {
        if (id === requestId) message('Loading the classifier. The first prediction can take longer.');
        return;
      }
      try {
        const state = await fetch(api + '/ready', {signal, cache:'no-store'});
        if (state.ok && !(await state.json()).ready && id === requestId && !matches.children.length) {
          message('Starting the model. Your photo will be analyzed automatically.');
        }
      } catch { /* The prediction request handles connection errors. */ }
    }, 1000);
    const response = await requestPrediction(photo, selected, signal)
      .finally(() => clearTimeout(waitNotice));
    const result = await response.json().catch(() => { throw Error('Prediction service unavailable. Please retry shortly.'); });
    if (id !== requestId) return;
    if (!response.ok) throw Error(result.error || 'Prediction failed.');
    results.set(selected, result);
    for (const item of result.results || []) results.set(item.model, item);
    message('');
    renderModels(result);
  } catch (err) {
    if (id === requestId) message(err.message, true);
  }
}

byId('browse').onclick = () => file.click();
file.onchange = () => {
  if (file.files.length) analyze(file.files[0]);
  file.value = '';
};
model.onchange = () => {
  if (streaming) message('Analyzing live frames…');
  if (current) analyze(current.photo, current.index, current.results);
};
examples.forEach((button,i) => button.onclick = () => analyze(null, i));
drop.ondragover = event => {event.preventDefault(); drop.classList.add('drag');};
drop.ondragleave = () => drop.classList.remove('drag');
drop.ondrop = event => {
  event.preventDefault();
  drop.classList.remove('drag');
  if (event.dataTransfer.files.length) analyze(event.dataTransfer.files[0]);
};

function frame(source, limit) {
  const canvas = document.createElement('canvas');
  const width = source.videoWidth || source.width, height = source.videoHeight || source.height;
  const scale = Math.min(1, limit / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(Error('Could not capture image.')), 'image/jpeg', .9));
}

live.onclick = async () => {
  if (streaming) return resetPhoto();
  resetPhoto();
  const id = requestId;
  streaming = true;
  live.querySelector('span').textContent = 'Stop camera';
  live.setAttribute('aria-pressed', 'true');
  controller = new AbortController();
  const signal = controller.signal;
  message('Waiting for camera permission…');
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('Camera access requires HTTPS or localhost.');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio:false, video:{facingMode:{ideal:'environment'}, width:{ideal:960}}
    });
    if (id !== requestId) return stream.getTracks().forEach(track => track.stop());
    stream.getVideoTracks()[0].onended = () => {
      if (id !== requestId) return;
      resetPhoto();
      message('Camera disconnected. Check device access and try again.', true);
    };
    camera.srcObject = stream;
    camera.hidden = false;
    await camera.play();
    if (id !== requestId) return;
    message('Analyzing live frames…');
    // Only capture another frame after the previous request completes.
    while (id === requestId) {
      const selected = model.value;
      const photo = await frame(camera, 640);
      if (signal.aborted) return;
      const response = await requestPrediction(photo, selected, signal);
      const result = await response.json().catch(() => ({}));
      if (id !== requestId) return;
      if (!response.ok && response.status !== 400 && response.status !== 429)
        throw Error(result.error || 'Prediction service unavailable. Restart the camera shortly.');
      if (selected === model.value) {
        message(result.error || '', !response.ok);
        if (response.ok) renderModels(result);
      }
      await new Promise(resolve => setTimeout(resolve, response.status === 429 ? 1500 : 600));
    }
  } catch (error) {
    if (id !== requestId) return;
    resetPhoto();
    message(error.name === 'NotAllowedError' ? 'Camera permission denied. You can still upload a photo.' : error.message, true);
  }
};
document.addEventListener('visibilitychange', () => { if (document.hidden && streaming) resetPhoto(); });
window.addEventListener('pagehide', () => { if (streaming) resetPhoto(); });
