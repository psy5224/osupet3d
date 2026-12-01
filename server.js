const http = require('http');
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const APP_PACKAGE = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
const APP_INFO = {
  version: APP_PACKAGE.version || '1.0.0',
  updatedAt: APP_PACKAGE.appUpdatedAt || null
};
const OUTPUT_WIDTH = 2304;
const OUTPUT_HEIGHT = 1728;
const BACKGROUND_RGB = { red: 0, green: 177, blue: 64 }; // #00B140
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([^#=]+)=(.*)$/);
    if (match && !process.env[match[1].trim()]) {
      process.env[match[1].trim()] = match[2].trim();
    }
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function requestError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', chunk => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > 45_000_000) {
        tooLarge = true;
        chunks.length = 0;
        reject(requestError('사진 용량이 너무 커요. 더 작은 사진을 선택해주세요.', 413));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(requestError('요청 형식이 올바르지 않아요.'));
      }
    });
    req.on('error', reject);
  });
}

function imageBlob(value) {
  const match = typeof value === 'string' && value.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw requestError('지원하지 않는 이미지 형식이에요. PNG, JPG, WEBP 사진을 넣어주세요.');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.toString('base64').replace(/=+$/, '') !== match[2].replace(/=+$/, '')) {
    throw requestError('사진 데이터가 올바르지 않아요.');
  }
  return {
    blob: new Blob([bytes], { type: match[1] }),
    ext: match[1].split('/')[1].replace('jpeg', 'jpg')
  };
}

const PROMPT = `참고 사진은 같은 반려동물 한 마리의 사진입니다. 이 개체가 네 발로 편안하게 서 있는 전신 실사 이미지 한 장을 생성해 주세요.

자세와 시점
카메라는 동물의 눈높이에 둡니다. 화면에서 머리는 왼쪽, 엉덩이는 오른쪽에 두고, 몸통은 완전한 좌측면에서 카메라 쪽으로 약 10°만 돌려 주세요. 어깨부터 엉덩이까지 옆 실루엣이 대부분 보이고 가슴 앞면은 살짝만 보이는 각도입니다. 몸통은 이 방향을 유지하면서 얼굴만 카메라 쪽으로 자연스럽게 돌려 양쪽 눈이 모두 보이게 해 주세요. 시선은 카메라를 향합니다. 네 발은 같은 높이의 바닥을 자연스럽게 딛고, 앞뒤 다리가 완전히 겹치지 않아 네 다리의 윤곽이 각각 보이게 해 주세요. 관절과 어깨는 힘을 빼고 편안하게 표현해 주세요.

개체의 고유한 외형
얼굴형, 눈·코·입·귀의 모양과 크기, 머리와 몸통의 비율, 다리 길이와 굵기를 실제 개체에 맞춰 주세요. 털색, 길이, 밀도, 질감, 불규칙한 무늬와 좌우 비대칭 특징도 해당 부위가 잘 보이는 사진을 기준으로 재현해 주세요. 외형을 미화하거나 일반적인 품종의 모습으로 바꾸거나 좌우 무늬를 반전하지 마세요. 꼬리가 확인되면 실제 길이와 두께, 형태, 말림 정도와 털의 특징을 유지하면서 끝까지 명확하게 보여 주세요. 꼬리가 없는 개체에는 꼬리를 그리지 말고, 모든 사진에서 확인할 수 없는 꼬리도 임의로 추가하지 마세요.

복부와 하체
복부에서 뒷다리 안쪽까지 모든 표면을 주변과 같은 색상, 길이, 밀도, 질감의 자연스러운 털로 연속되게 덮어 주세요. 생식기나 성별을 구분할 수 있는 신체적 특징은 표현하지 마세요. 하복부는 불필요한 돌출부 없이 매끄러운 털 실루엣으로 표현해 주세요.

화면 구성과 크기
가로 4:3 고정 와이드숏입니다. 참고 전신 사진에서 동물이 화면 안에서 차지하는 크기와 비율을 유지해 주세요. 여러 장이면 귀·발·꼬리까지 전신이 보이는 첫 번째 사진을 구도와 크기의 기준으로 삼고, 다른 사진은 외형 디테일을 참고해 주세요. 얼굴 클로즈업만 있는 경우에는 개체의 자연스러운 신체 비율에 맞춰 전신을 담아 주세요. 동물은 화면 중앙에 두고 확대하거나 축소하지 마세요. 귀 끝, 네 발의 발끝, 확인되는 꼬리 끝까지 모두 프레임 안에 담고 과도한 원근 왜곡을 피해주세요.

배경과 이미지 품질
최종 배경은 균일한 크로마키 그린 #00B140(RGB 0, 177, 64)으로 합성됩니다. 지금은 동물만 정교하게 분리한 투명 배경 PNG를 생성해 주세요. 바닥과 벽, 수평선은 보이지 않게 하고 발밑 그림자, 반사, 그라데이션, 배경 조명과 녹색 색번짐은 제외해 주세요. 무늬 사이의 털과 가는 수염, 귀·꼬리 가장자리는 실제 사진처럼 섬세하게 살리고, 몸 바깥과 다리 사이의 빈 공간은 완전히 투명하게 두세요. 소품, 목줄 등 액세서리, 텍스트, 장식 요소는 추가하지 마세요.`;

function getSubjectBounds({ data, width, height }) {
  let left = width, right = -1, top = height, bottom = -1;
  let hasBackground = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] === 0) {
        hasBackground = true;
        continue;
      }
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (!hasBackground || right < left) {
    throw new Error('동물과 투명 배경을 구분할 수 있는 이미지를 받지 못했어요.');
  }
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

function centerSubject(image) {
  const box = getSubjectBounds(image);
  const left = Math.floor((image.width - box.width) / 2);
  const top = Math.floor((image.height - box.height) / 2);
  if (left === box.left && top === box.top) return;

  // Copy whole RGBA rows without resampling, including partially transparent fur.
  const output = Buffer.alloc(image.data.length);
  const rowBytes = box.width * 4;
  for (let y = 0; y < box.height; y++) {
    const src = ((box.top + y) * image.width + box.left) * 4;
    const dst = ((top + y) * image.width + left) * 4;
    image.data.copy(output, dst, src, src + rowBytes);
  }
  image.data = output;
}

async function composeOutput(b64) {
  if (typeof b64 !== 'string' || !b64) throw new Error('완성 이미지를 받지 못했어요.');
  const png = Buffer.from(b64, 'base64');
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (png.length < 33 || !png.subarray(0, 8).equals(signature) || png.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('완성된 PNG 이미지가 올바르지 않아요. 다시 시도해주세요.');
  }
  if (png.readUInt32BE(16) !== OUTPUT_WIDTH || png.readUInt32BE(20) !== OUTPUT_HEIGHT) {
    throw new Error('요청한 4:3 크기의 이미지를 받지 못했어요. 다시 시도해주세요.');
  }
  const image = new PNG({ colorType: 2, inputColorType: 6, bgColor: BACKGROUND_RGB });
  await new Promise((resolve, reject) => {
    image.parse(png, error => error ? reject(error) : resolve());
  });
  centerSubject(image);
  // Encoding RGBA as RGB blends the fur edges against the chosen background.
  return new Promise((resolve, reject) => {
    const chunks = [];
    image.on('data', chunk => chunks.push(chunk));
    image.once('error', reject);
    image.once('end', () => resolve(Buffer.concat(chunks).toString('base64')));
    image.pack();
  });
}

async function generate(req, res) {
  if (!process.env.OPENAI_API_KEY) {
    return json(res, 503, { error: '서버에 OPENAI_API_KEY가 설정되지 않았어요.' });
  }

  let form;
  try {
    const body = await readJson(req);
    const images = body && body.images;
    if (!Array.isArray(images) || images.length < 1 || images.length > 6) {
      throw requestError('강아지 또는 고양이 사진을 1장 이상 6장 이하로 넣어주세요.');
    }
    form = new FormData();
    images.forEach((value, index) => {
      const file = imageBlob(value);
      form.append('image[]', file.blob, 'pet-' + (index + 1) + '.' + file.ext);
    });
  } catch (error) {
    return json(res, error.status || 400, { error: error.message || '사진을 읽지 못했어요.' });
  }

  form.append('prompt', PROMPT);
  form.append('model', 'gpt-image-2.6-sunburst');
  form.append('quality', 'high');
  form.append('size', OUTPUT_WIDTH + 'x' + OUTPUT_HEIGHT);
  form.append('n', '1');
  form.append('background', 'transparent');
  form.append('output_format', 'png');

  try {
    const apiRes = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY },
      body: form
    });
    const result = await apiRes.json();
    if (!apiRes.ok) {
      throw new Error((result.error && result.error.message) || '이미지를 만들지 못했어요.');
    }
    const b64 = result.data && result.data[0] && result.data[0].b64_json;
    const output = await composeOutput(b64);
    return json(res, 200, { image: 'data:image/png;base64,' + output });
  } catch (error) {
    return json(res, 502, { error: error.message || '잠시 후 다시 시도해주세요.' });
  }
}

const server = http.createServer((req, res) => {
  let clean;
  try {
    clean = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    return json(res, 400, { error: '요청 주소가 올바르지 않아요.' });
  }
  if (req.method === 'POST' && clean === '/api/generate') return generate(req, res);
  if (req.method === 'GET' && clean === '/api/version') return json(res, 200, APP_INFO);
  if (clean.startsWith('/api/')) return json(res, 404, { error: '요청한 기능을 찾을 수 없어요.' });
  if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 요청이에요.' });

  const target = path.resolve(PUBLIC, '.' + (clean === '/' ? '/index.html' : clean));
  const relative = path.relative(PUBLIC, target);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    return json(res, 403, { error: '접근할 수 없어요.' });
  }
  fs.readFile(target, (error, data) => {
    if (error) return json(res, 404, { error: '페이지를 찾을 수 없어요.' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(target)] || 'application/octet-stream' });
    res.end(data);
  });
});

if (require.main === module) {
  server.listen(PORT, () => console.log('오수펫 추모공원: http://localhost:' + PORT));
}

module.exports = { server };
