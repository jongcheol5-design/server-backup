const http = require('http');
const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');

const PORT = 3000;
const BASE_DIR = 'D:\\server\\my\\BookMemos';
const EXCEL_DIR = 'D:\\server\\my\\excel';
const CACHE_FILE = 'D:\\server\\memos_cache.json';
const SECTIONS = ['인문','경제_경영','정보_과학','역사_철학_소설등'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function sendJSON(res, data) {
  res.writeHead(200, Object.assign({'Content-Type': 'application/json; charset=utf-8'}, CORS));
  res.end(JSON.stringify(data));
}

const memoCache = {};
let allMemos = [];

function saveCacheFile() {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(allMemos, null, 2), 'utf-8');
    console.log(`캐시 저장 완료: ${allMemos.length}개`);
  } catch(e) {
    console.error('캐시 저장 실패:', e.message);
  }
}

function loadCacheFile() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const data = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
      allMemos = data;
      console.log(`캐시 로드 완료: ${allMemos.length}개 (파싱 생략)`);
      return true;
    }
  } catch(e) {
    console.error('캐시 로드 실패:', e.message);
  }
  return false;
}

async function parseDocx(filePath, fileName) {
  if (memoCache[filePath]) return memoCache[filePath];
  try {
    const result = await mammoth.extractRawText({ path: filePath });
    const text = result.value;
    const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);

    const base = fileName.replace(/\.(docx|doc)$/i, '').replace(/_\d{6,8}$/, '');
    let title, author;
    if (base.indexOf(' _ ') >= 0) {
      const p = base.split(' _ '); title = p[0].trim(); author = p[1].trim();
    } else if (base.indexOf('___') >= 0) {
      const p = base.split('___'); title = p[0].replace(/_/g,' ').trim(); author = p[1].replace(/_/g,' ').trim();
    } else if (base.indexOf('._') >= 0) {
      const p = base.split('._'); title = p[0].trim(); author = p[1].replace(/_/g,' ').trim();
    } else {
      const idx = base.lastIndexOf('_');
      if (idx > 0) { title = base.slice(0,idx).replace(/_/g,' ').trim(); author = base.slice(idx+1).replace(/_/g,' ').trim(); }
      else { title = base.replace(/_/g,' ').trim(); author = ''; }
    }

    let comment = '';
    for (let i = 0; i < Math.min(lines.length, 15); i++) {
      const m = lines[i].match(/[_＿]\s*['\u2018\u2019"](.*?)['\u2018\u2019"]/);
      if (m) { comment = m[1].trim(); break; }
    }

    let rating = null;
    for (let i = 0; i < Math.min(lines.length, 15); i++) {
      const rm = lines[i].match(/별점\s*[：:]\s*([\d.]+)/);
      if (rm) { rating = parseFloat(rm[1]); break; }
    }

    let completionRate = '';
    for (let i = 0; i < Math.min(lines.length, 15); i++) {
      const crm = lines[i].match(/완독률\s*[：:]\s*(\d+%?)/);
      if (crm) { completionRate = crm[1]; break; }
    }

    let metaEnd = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].match(/별점\s*[：:]/)) { metaEnd = i + 2; break; }
    }
    const bodyText = lines.slice(metaEnd).join('\n');
    const chunks = bodyText.split(/\d{4}\.\d{2}\.\d{2}\s+\d{2}:\d{2}/);
    const excerpts = [];
    for (const chunk of chunks) {
      const paras = chunk.split(/\n+/).map(l => l.trim()).filter(l => l.length > 0);
      for (const l of paras) {
        if (l.length < 15) continue;
        if (l.match(/^\d+장\s|^책을 펴내며|^서문|^옮긴이|^페이지\s*\d/)) continue;
        if (l.match(/^인문_경제_경영$|^정보_과학$|^철학/)) continue;
        excerpts.push(l);
      }
    }

    const memo = { title, author, comment, rating, completionRate, excerpts };
    memoCache[filePath] = memo;
    return memo;
  } catch (e) {
    console.error('파싱 오류:', fileName, e.message);
    return null;
  }
}

async function preloadMemos() {
  if (loadCacheFile()) return;

  console.log('메모 파싱 시작...');
  let count = 0;
  allMemos = [];
  for (const section of SECTIONS) {
    const sectionPath = path.join(BASE_DIR, section);
    if (!fs.existsSync(sectionPath)) continue;
    const files = fs.readdirSync(sectionPath).filter(f => f.endsWith('.docx'));
    for (const file of files) {
      const fp = path.join(sectionPath, file);
      const memo = await parseDocx(fp, file);
      if (memo) allMemos.push({ section, ...memo });
      count++;
      if (count % 50 === 0) console.log(`파싱 중... ${count}개`);
    }
  }
  console.log(`메모 파싱 완료: ${count}개`);
  saveCacheFile();
}

const server = http.createServer(async function(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); res.end(); return; }
  const url = req.url;

  if (url.startsWith('/files')) {
    try {
      const params = new URLSearchParams(url.includes('?') ? url.split('?')[1] : '');
      const page = parseInt(params.get('page') || '0');
      const pageSize = parseInt(params.get('size') || '100');
      const result = [];
      SECTIONS.forEach(function(section) {
        const sectionPath = path.join(BASE_DIR, section);
        if (!fs.existsSync(sectionPath)) return;
        fs.readdirSync(sectionPath).forEach(function(file) {
          if (!file.endsWith('.docx')) return;
          const fp = path.join(sectionPath, file);
          const stat = fs.statSync(fp);
          result.push({ section, name: file, path: section + '/' + file, mtime: stat.mtimeMs });
        });
      });
      sendJSON(res, { total: result.length, page, pageSize, files: result.slice(page * pageSize, (page + 1) * pageSize) });
    } catch(e) { res.writeHead(500, CORS); res.end(JSON.stringify({error: e.message})); }
    return;
  }

  if (url === '/memos') {
    sendJSON(res, allMemos);
    return;
  }

  if (url === '/refresh') {
    try {
      if (fs.existsSync(CACHE_FILE)) fs.unlinkSync(CACHE_FILE);
      allMemos = [];
      Object.keys(memoCache).forEach(k => delete memoCache[k]);
      preloadMemos();
      sendJSON(res, { message: '갱신 시작됨' });
    } catch(e) { res.writeHead(500, CORS); res.end(JSON.stringify({error: e.message})); }
    return;
  }

  if (url.startsWith('/file?path=')) {
    const filePath = decodeURIComponent(url.replace('/file?path=', ''));
    const fullPath = path.join(BASE_DIR, filePath);
    if (!fullPath.startsWith(BASE_DIR)) { res.writeHead(403, CORS); res.end('Forbidden'); return; }
    try {
      const data = fs.readFileSync(fullPath);
      res.writeHead(200, Object.assign({'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document','Content-Length': data.length}, CORS));
      res.end(data);
    } catch(e) { res.writeHead(404, CORS); res.end('Not found'); }
    return;
  }

  if (url === '/excel') {
    try {
      const files = fs.readdirSync(EXCEL_DIR).filter(f => f.endsWith('.xlsx') || f.endsWith('.xls'))
        .map(f => { const stat = fs.statSync(path.join(EXCEL_DIR, f)); return { name: f, mtime: stat.mtimeMs }; });
      sendJSON(res, files);
    } catch(e) { res.writeHead(500, CORS); res.end(JSON.stringify({error: e.message})); }
    return;
  }

  if (url.startsWith('/excel?name=')) {
    const fileName = decodeURIComponent(url.replace('/excel?name=', ''));
    const fullPath = path.join(EXCEL_DIR, fileName);
    if (!fullPath.startsWith(EXCEL_DIR)) { res.writeHead(403, CORS); res.end('Forbidden'); return; }
    try {
      const data = fs.readFileSync(fullPath);
      res.writeHead(200, Object.assign({'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Length': data.length}, CORS));
      res.end(data);
    } catch(e) { res.writeHead(404, CORS); res.end('Not found'); }
    return;
  }

const publicDir = 'D:\\server\\public';
const filePath = path.join(publicDir, url === '/' ? 'index.html' : url);
if (fs.existsSync(filePath)) {
  const ext = path.extname(filePath);
  const mime = {'.html':'text/html','.js':'application/javascript','.css':'text/css'};
  res.writeHead(200, {'Content-Type': (mime[ext] || 'text/plain') + '; charset=utf-8'});
  res.end(fs.readFileSync(filePath));
  return;
}
res.writeHead(404); res.end('Not found');
});

server.listen(PORT, function() {
  console.log(`서버 실행 중: http://localhost:${PORT}`);
  preloadMemos();
});