// POST /api/apply — 무료 AEO 계정 진단 신청 접수
// 브라우저에서 받은 JSON을 서버에서 Google Forms 응답 엔드포인트로 전달한다.

const FORM_RESPONSE_URL =
  'https://docs.google.com/forms/d/e/1FAIpQLSdOKu5Zbbyn1-uKGcNEvNhvWvNgqHK7Cgz6efeEMtkxTcDpHQ/formResponse';

const ENTRY = {
  name: 'entry.3ab65629',
  business: 'entry.694b5a10',
  industry: 'entry.6b13ac83',
  region: 'entry.20281232',
  instagram: 'entry.1ec8ea26',
  blog: 'entry.4cd09ab3',
  concern: 'entry.627ce334',
  ask: 'entry.247db6a1',
  contact: 'entry.22e83a75',
  consent: 'entry.1229d154'
};

const LIMITS = {
  name: 40,
  business: 60,
  industry: 40,
  region: 40,
  instagram: 60,
  blog: 200,
  concern: 100,
  ask: 500,
  contact: 80
};

function clean(value, max) {
  if (value === null || value === undefined) return '';
  // 제어문자는 공백으로 바꾸고 앞뒤 공백을 제거한 뒤 길이를 제한한다.
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, max);
}

function hasConsent(value) {
  return value === true || value === 'true' || value === 'on' || value === '1' || value === '동의함';
}

function send(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.end(JSON.stringify(payload));
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.statusCode = 204;
    return res.end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return send(res, 405, { ok: false, error: 'method_not_allowed' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    if (body.length > 8000) return send(res, 413, { ok: false, error: 'payload_too_large' });
    try {
      body = JSON.parse(body || '{}');
    } catch (e) {
      return send(res, 400, { ok: false, error: 'invalid_json' });
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return send(res, 400, { ok: false, error: 'invalid_body' });
  }

  // 스팸 방지: 화면에 보이지 않는 botcheck에 값이 있으면 조용히 성공 응답만 준다.
  if (clean(body.botcheck, 100)) {
    return send(res, 200, { ok: true });
  }

  const values = {
    name: clean(body.name, LIMITS.name),
    business: clean(body.business, LIMITS.business),
    industry: clean(body.industry, LIMITS.industry),
    region: clean(body.region, LIMITS.region),
    instagram: clean(body.instagram, LIMITS.instagram),
    blog: clean(body.blog, LIMITS.blog),
    concern: clean(body.concern, LIMITS.concern),
    ask: clean(body.ask, LIMITS.ask),
    contact: clean(body.contact, LIMITS.contact)
  };

  const missing = [];
  if (!values.name) missing.push('name');
  if (!values.business) missing.push('business');
  if (!values.industry) missing.push('industry');
  if (!values.contact) missing.push('contact');
  if (missing.length) {
    return send(res, 400, { ok: false, error: 'missing_required', fields: missing });
  }
  if (!hasConsent(body.consent)) {
    return send(res, 400, { ok: false, error: 'consent_required' });
  }

  const params = new URLSearchParams();
  Object.keys(values).forEach(function (key) {
    params.append(ENTRY[key], values[key]);
  });
  params.append(ENTRY.consent, '동의함');

  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, 9000);

  try {
    const upstream = await fetch(FORM_RESPONSE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
      },
      body: params.toString(),
      redirect: 'follow',
      signal: controller.signal
    });

    let pageText = '';
    try {
      pageText = await upstream.text();
    } catch (e) {
      pageText = '';
    }

    const closed = pageText.indexOf('응답을 받지 않습니다') !== -1 ||
      pageText.indexOf('문제가 발생했습니다') !== -1;

    if (!upstream.ok || upstream.status >= 400 || closed) {
      console.error('[apply] Google Forms rejected the submission', upstream.status, closed ? 'closed_or_error_page' : '');
      return send(res, 502, { ok: false, error: 'upstream_failed', status: upstream.status });
    }

    return send(res, 200, { ok: true });
  } catch (e) {
    const aborted = e && e.name === 'AbortError';
    console.error('[apply] Google Forms request failed', aborted ? 'timeout' : 'network');
    return send(res, 502, { ok: false, error: aborted ? 'upstream_timeout' : 'upstream_unreachable' });
  } finally {
    clearTimeout(timer);
  }
};
