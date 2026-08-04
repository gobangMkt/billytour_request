var SPREADSHEET_ID    = '1VeaQZPEn9Wnf3Yz_2Empz9Hzg1sg4NvYjB6lz4a48QY';
// 결제요청 알림톡 — 상품별 템플릿 (버튼 URL에 토스링크가 직접 박혀있어 상품마다 분리)
var TEMPLATE_PAYMENT_GLOBAL  = 'KA01TP260604073418605liV8A9eAgGY';  // 빌리투어_결제요청_글로벌
var TEMPLATE_PAYMENT_SHORTS  = 'KA01TP2606090944184923jC2HDupV2e';  // 빌리투어_결제요청_숏츠 (영업일 5일 통일)
var TEMPLATE_COMPLETE_GLOBAL = 'KA01TP260604101754901FfZqGa9ktQf';  // 빌리투어_작업완료_글로벌 (유튜브 업로드 완료)
var TEMPLATE_COMPLETE_SHORTS = 'KA01TP260604101954648epByHA94rV6';  // 빌리투어_작업완료_숏츠 (릴스/인스타 업로드 완료)

// 토스 결제링크 (참고용 — 실제 발송은 위 템플릿 버튼에 박힌 URL 사용)
var PAY_LINK_GLOBAL = 'https://s.tosspayments.com/BnpMF3uoUf7';  // 글로벌재구매 (440,000)
var PAY_LINK_SHORTS = 'https://s.tosspayments.com/BnpMF-HA2If';  // 숏츠단건 (110,000)

// 유튜브 크롤링 결과 시트 (영상↔지점 URL 매핑) — 영상ID로 lookup
var CRAWL_SHEET_ID = '1VVF9eztv8DwyEgxrf92KhtKmZilXrZSJNFhKRepbUQ4';
var CRAWL_TAB      = '크롤링 결과';
// YouTube Data API 키는 Script Property 'YT_API_KEY' 로 저장 (시트 미스 시 폴백용)

/* ───────────────────────────────────────────
   설정 시트 읽기
   A열: 키, B열: 값
   1행: active (ON/OFF)
   2행: startDate
   3행: endDate
─────────────────────────────────────────── */
function getSettings() {
  var ss   = SpreadsheetApp.openById(SPREADSHEET_ID);
  var s    = ss.getSheetByName('설정');
  var data = s.getRange(1, 1, 4, 2).getValues();
  return {
    active:    String(data[0][1]).trim(),
    startDate: data[1][1] ? new Date(data[1][1]) : null,
    endDate:   data[2][1] ? new Date(data[2][1]) : null,
    // 4행 B열: 알림 받을 이메일 (콤마/공백 구분, 여러 명 가능). 비면 기본값 사용
    notifyEmails: String(data[3][1] || '')
      .split(/[,\s]+/).filter(function(x){ return x; }).join(',')
  };
}

/* ───────────────────────────────────────────
   이벤트 활성 여부 확인
─────────────────────────────────────────── */
function checkAccess() {
  var cfg = getSettings();
  var now = new Date();

  if (cfg.active !== 'ON') return { ok: false, reason: '현재 신청을 받지 않고 있어요.' };

  if (cfg.startDate) {
    cfg.startDate.setHours(0, 0, 0, 0);
    if (now < cfg.startDate) {
      var diff = Math.ceil((cfg.startDate - now) / 86400000);
      return { ok: false, reason: diff + '일 후 신청 가능합니다.' };
    }
  }

  if (cfg.endDate) {
    cfg.endDate.setHours(23, 59, 59, 999);
    if (now > cfg.endDate) return { ok: false, reason: '신청 기간이 마감되었어요.' };
  }

  return { ok: true };
}

/* ───────────────────────────────────────────
   중복 신청 체크 (동일 URL + 동일 상품)
   신청 내역: D(4) 빌리투어URL, G(7) 상품선택
─────────────────────────────────────────── */
function checkDuplicate(tourUrl, product) {
  var ss      = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sheet   = ss.getSheetByName('신청 내역');
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;

  var data           = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
  var normalizedUrl  = String(tourUrl).trim().toLowerCase();
  var normalizedProd = String(product).trim();

  for (var i = 0; i < data.length; i++) {
    var rowUrl  = String(data[i][3]).trim().toLowerCase();  // D 빌리투어URL
    var rowProd = String(data[i][6]).trim();                // G 상품선택
    if (rowUrl === normalizedUrl && rowProd === normalizedProd) return true;
  }
  return false;
}

/* ───────────────────────────────────────────
   신청 폼 저장
   신청 내역(11열) — 신청폼 입력 순서:
     A=신청일시, B=이름, C=연락처, D=빌리투어URL,
     E=지점명, F=지점주소, G=상품선택, H=추가요청사항,
     I=결제완료일, J=결제링크발송(발송대기/발송하기/발송완료), K=발송시간
─────────────────────────────────────────── */
function submitForm(formData) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  // 중복 체크
  if (checkDuplicate(formData.tourUrl, formData.product)) {
    return { success: false, reason: 'duplicate' };
  }

  var sheet = ss.getSheetByName('신청 내역');

  // 헤더가 없으면 생성
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['신청일시', '이름', '연락처', '빌리투어 URL', '지점명', '지점주소',
                     '상품 선택', '추가 요청사항', '결제완료일',
                     '결제링크 발송', '발송시간']);
    sheet.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#f0f0f0');
  }

  var now          = new Date();
  var productLabel = formData.product === 'A' ? '글로벌재구매' : '숏츠단건';

  sheet.appendRow([
    now,
    formData.name       || '',
    formData.phone      || '',
    formData.tourUrl    || '',
    formData.branchName || '',
    formData.branchAddr || '',
    productLabel,
    formData.memo       || '',
    '',
    '발송대기',
    ''
  ]);

  // J열(결제링크 발송) "발송대기" 명시 (체크박스 서식 잔재 방지)
  var newRow = sheet.getLastRow();
  sheet.getRange(newRow, 10).setValue('발송대기');

  // ── 작업 내역 시트에도 기록 (제작 관리용) ──
  // 작업 내역(11열) — 신청내역과 동일 순서:
  // A=신청일시, B=이름, C=연락처, D=빌리투어URL, E=지점명, F=지점주소, G=상품,
  // H=결과물URL, I=완료일, J=완료알림발송, K=발송시간
  var workSheet = ss.getSheetByName('작업 내역');
  if (workSheet) {
    if (workSheet.getLastRow() === 0) {
      workSheet.appendRow(['신청일시', '이름', '연락처', '빌리투어 URL', '지점명', '지점주소',
                           '상품', '결과물 URL', '완료일',
                           '완료알림 발송', '발송시간']);
      workSheet.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#f0f0f0');
    }
    workSheet.appendRow([
      now, formData.name || '', formData.phone || '',
      formData.tourUrl || '', formData.branchName || '', formData.branchAddr || '', productLabel,
      '', '', '발송대기', ''
    ]);
    workSheet.getRange(workSheet.getLastRow(), 10).setValue('발송대기');
  }

  // 신청 접수 이메일 알림
  try {
    var NOTIFY_EMAIL = getSettings().notifyEmails || 'archoit94@neoflat.net';
    var subject = '[빌리투어] 새 신청 접수 — ' + (formData.name || '') + ' / ' + productLabel;
    var body = [
      '새로운 빌리투어 신청이 접수됐어요.',
      '',
      '신청일시: ' + Utilities.formatDate(now, 'Asia/Seoul', 'yyyy-MM-dd HH:mm'),
      '상품: ' + productLabel,
      '이름: ' + (formData.name || ''),
      '전화번호: ' + (formData.phone || ''),
      '지점명: ' + (formData.branchName || ''),
      '지점 주소: ' + (formData.branchAddr || ''),
      '빌리투어 URL: ' + (formData.tourUrl || ''),
      '',
      '▶ 신청 내역 확인: https://docs.google.com/spreadsheets/d/' + SPREADSHEET_ID,
    ].join('\n');
    MailApp.sendEmail(NOTIFY_EMAIL, subject, body);
  } catch(mailErr) {}

  return { success: true };
}

/* ───────────────────────────────────────────
   유튜브 영상 기본정보 조회 (oEmbed, 서버 경유 — CORS 우회)
─────────────────────────────────────────── */
function getYoutubeInfo(url) {
  var out = { ok: false, title: '', channel: '', thumbnail: '', placeUrl: '' };
  try {
    var api = 'https://www.youtube.com/oembed?url=' + encodeURIComponent(url) + '&format=json';
    var res = UrlFetchApp.fetch(api, { muteHttpExceptions: true });
    if (res.getResponseCode() === 200) {
      var d = JSON.parse(res.getContentText());
      out.ok        = true;
      out.title     = d.title || '';
      out.channel   = d.author_name || '';
      out.thumbnail = d.thumbnail_url || '';
    }
  } catch (err) {
    Logger.log('oEmbed 실패: ' + err);
  }

  // oEmbed엔 설명란이 없으므로 워치 페이지에서 place URL을 별도 확인
  var videoId = extractVideoId(url);
  if (videoId) {
    var wp = fetchVideoPage(videoId);
    out.probe = wp.probe || null;   // 스크래핑 실패 원인 진단용(HTTP 코드·차단 여부)
    if (wp.ok) {
      out.ok       = true;
      out.placeUrl = wp.placeUrl || '';
      out.title    = out.title || wp.title;
    }
  }
  return out;
}

/* ───────────────────────────────────────────
   유튜브 URL → 영상ID 추출
   youtu.be/ID, watch?v=ID, /shorts/ID, /embed/ID 모두 처리
─────────────────────────────────────────── */
function extractVideoId(url) {
  if (!url) return '';
  var s = String(url).trim();
  var m;
  m = s.match(/[?&]v=([A-Za-z0-9_-]{11})/);    if (m) return m[1];
  m = s.match(/youtu\.be\/([A-Za-z0-9_-]{11})/); if (m) return m[1];
  m = s.match(/\/shorts\/([A-Za-z0-9_-]{11})/);  if (m) return m[1];
  m = s.match(/\/embed\/([A-Za-z0-9_-]{11})/);   if (m) return m[1];
  m = s.match(/([A-Za-z0-9_-]{11})/);            if (m) return m[1];
  return '';
}

/* ───────────────────────────────────────────
   유튜브 URL → 지점 정보 해석 (메인 엔드포인트)
   1) 크롤링 시트에서 영상ID로 place URL lookup
   2) 없으면 유튜브 워치 페이지 스크래핑 (폴백 A, 키 불필요)
   3) 그래도 없으면 YouTube Data API (폴백 B, YT_API_KEY 있을 때만)
   4) place URL → 고방 페이지 스크래핑으로 지점명·주소·썸네일
─────────────────────────────────────────── */
function resolvePlace(url) {
  var videoId = extractVideoId(url);
  if (!videoId) return { ok: false, reason: 'invalid_url' };

  var placeUrl = '', ytTitle = '', phone = '', source = '';
  var branchName = '', branchAddr = '', thumbnail = '', walking = '';
  var cs = null, hitRow = -1;

  // 1) 크롤링 시트 lookup
  //    C=영상ID, A=영상제목, E=place URL, F=대표번호, G=지점명, H=주소, I=썸네일, J=도보
  try {
    cs = SpreadsheetApp.openById(CRAWL_SHEET_ID).getSheetByName(CRAWL_TAB);
    if (cs) {
      var found = cs.createTextFinder(videoId).matchEntireCell(true).findNext();
      if (found && found.getColumn() === 3) {  // C열(영상ID)만 정확 일치
        hitRow = found.getRow();
        var v = cs.getRange(hitRow, 1, 1, 10).getValues()[0];
        ytTitle    = String(v[0] || '').trim();
        placeUrl   = String(v[4] || '').trim();
        phone      = String(v[5] || '').trim();
        branchName = String(v[6] || '').trim();  // G
        branchAddr = String(v[7] || '').trim();  // H
        thumbnail  = String(v[8] || '').trim();  // I
        walking    = String(v[9] || '').trim();  // J
        source     = 'sheet';
      }
    }
  } catch (err) {
    Logger.log('크롤링 시트 조회 실패: ' + err);
  }

  // 2) 폴백 A: 유튜브 워치 페이지 스크래핑 (API 키 불필요 — 설명란 place URL이 HTML에 그대로 박힘)
  if (!placeUrl) {
    var wp = fetchVideoPage(videoId);
    if (wp.ok) {
      ytTitle = ytTitle || wp.title;
      if (wp.placeUrl) { placeUrl = wp.placeUrl; source = 'scrape'; }
    }
  }

  // 3) 폴백 B: YouTube Data API → 설명란에서 place URL 추출 (Script Property YT_API_KEY 있을 때만)
  if (!placeUrl) {
    var api = fetchVideoSnippet(videoId);
    if (api.ok) {
      ytTitle = api.title || ytTitle;
      var pm = extractPlaceUrl(String(api.description || ''));
      if (pm) { placeUrl = pm; source = 'api'; }
    }
  }

  if (!placeUrl) return { ok: false, reason: 'no_place', ytTitle: ytTitle };

  // 4) 지점 상세 — 시트에 지점명·주소가 이미 있으면 스크래핑 생략(빠른 경로)
  if (!branchName || !branchAddr) {
    var info = fetchPlaceInfo(placeUrl);
    branchName = branchName || info.branchName;
    branchAddr = branchAddr || info.branchAddr;
    thumbnail  = thumbnail  || info.thumbnail;
    walking    = walking    || info.walking;

    // 시트 행이 있으면 G~J에 캐싱(lazy backfill) → 다음 조회부터 즉시
    if (cs && hitRow > 0) {
      try {
        if (String(cs.getRange(1, 7).getValue()).trim() === '') {
          cs.getRange(1, 7, 1, 4).setValues([['지점명', '주소', '썸네일', '도보']]);
        }
        cs.getRange(hitRow, 7, 1, 4).setValues([[branchName, branchAddr, thumbnail, walking]]);
      } catch (e) {
        Logger.log('시트 백필 실패: ' + e);
      }
    }
  }

  return {
    ok:         true,
    source:     source,
    placeUrl:   placeUrl,
    ytTitle:    ytTitle,
    phone:      phone,
    branchName: branchName || '',
    branchAddr: branchAddr || '',
    thumbnail:  thumbnail  || '',
    walking:    walking    || ''
  };
}

/* 유튜브 워치 페이지 스크래핑 → 설명란의 place URL + 영상 제목 (API 키 불필요)
   크롤링 시트에 아직 없는 신규 영상도 처리하기 위한 1차 폴백 */
function fetchVideoPage(videoId) {
  try {
    var res = UrlFetchApp.fetch('https://www.youtube.com/watch?v=' + videoId, {
      muteHttpExceptions: true,
      followRedirects: true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        'Accept-Language': 'ko-KR,ko;q=0.9'
      }
    });
    var code = res.getResponseCode();
    var html = code === 200 ? res.getContentText('UTF-8') : '';
    // probe: 실패 원인 진단용. 429 = 유튜브가 GAS 이그레스 IP를 레이트리밋한 상태
    var probe = { code: code, len: html.length, hasDesc: html.indexOf('shortDescription') >= 0 };
    if (code !== 200) return { ok: false, probe: probe };
    return { ok: true, placeUrl: extractPlaceUrl(html), title: extractOgTitle(html), probe: probe };
  } catch (err) {
    Logger.log('워치 페이지 스크래핑 실패: ' + err);
    return { ok: false, probe: { error: String(err) } };
  }
}

/* 임의 텍스트/HTML에서 고방 place URL 추출
   평문(gobang.kr/place/123) · JSON 이스케이프(gobang.kr\/place\/123) · 유튜브 redirect 인코딩(%2F) 모두 처리 */
function extractPlaceUrl(text) {
  if (!text) return '';
  var s = String(text);
  var m = s.match(/gobang\.kr\\?\/place\\?\/(\d+)/);
  if (m) return 'https://gobang.kr/place/' + m[1];
  m = s.match(/gobang\.kr%2Fplace%2F(\d+)/i);
  if (m) return 'https://gobang.kr/place/' + m[1];
  return '';
}

/* og:title → 영상 제목 (HTML 엔티티 복원) */
function extractOgTitle(html) {
  var m = String(html || '').match(/<meta\s+property="og:title"\s+content="([^"]*)"/i);
  if (!m) return '';
  return m[1]
    .replace(/&#(\d+);/g, function(_, d) { return String.fromCharCode(Number(d)); })
    .replace(/&#x([0-9a-fA-F]+);/g, function(_, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .trim();
}

/* YouTube Data API videos.list → 제목·설명란 */
function fetchVideoSnippet(videoId) {
  try {
    var key = PropertiesService.getScriptProperties().getProperty('YT_API_KEY');
    if (!key) return { ok: false };
    var url = 'https://www.googleapis.com/youtube/v3/videos?part=snippet&id=' + videoId + '&key=' + key;
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return { ok: false };
    var d = JSON.parse(res.getContentText());
    if (!d.items || !d.items.length) return { ok: false };
    var sn = d.items[0].snippet;
    return { ok: true, title: sn.title || '', description: sn.description || '' };
  } catch (err) {
    return { ok: false };
  }
}

/* 고방 place 페이지 → 지점명·주소·썸네일·도보정보 (Mozilla UA 스크래핑) */
function fetchPlaceInfo(placeUrl) {
  var out = { branchName: '', branchAddr: '', thumbnail: '', walking: '' };
  try {
    var res = UrlFetchApp.fetch(placeUrl, {
      muteHttpExceptions: true,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    });
    if (res.getResponseCode() !== 200) return out;
    var html = res.getContentText('UTF-8');

    // 주소: Next.js 데이터의 addrFullBunji (가장 안정적)
    var am = html.match(/"addrFullBunji"\s*:\s*"([^"]+)"/);
    if (am) out.branchAddr = am[1];

    // 지점명: JSON title의 첫 " - " 앞 → 폴백 og:title 마지막 " - " 뒤
    var tm = html.match(/"title"\s*:\s*"([^"]+?)\s*-\s*[^"]*"/);
    if (tm) {
      out.branchName = tm[1].trim();
    } else {
      var ogt = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i);
      if (ogt) {
        var parts = ogt[1].split(' - ');
        out.branchName = parts[parts.length - 1].trim();
      }
    }

    // 썸네일
    var im = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i);
    if (im) out.thumbnail = im[1];

    // 도보정보 (og:description, 예: "갈산역 도보 1분 (갈산동)")
    var dm = html.match(/<meta\s+property="og:description"\s+content="([^"]+)"/i);
    if (dm) out.walking = dm[1];

    return out;
  } catch (err) {
    return out;
  }
}

/* ───────────────────────────────────────────
   SOLAPI HMAC-SHA256 인증 헤더
─────────────────────────────────────────── */
function getSolapiAuthHeader() {
  var props     = PropertiesService.getScriptProperties();
  var apiKey    = props.getProperty('SOLAPI_API_KEY');
  var apiSecret = props.getProperty('SOLAPI_API_SECRET');
  var date      = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  var salt      = Utilities.getUuid();
  var signature = Utilities.computeHmacSha256Signature(date + salt, apiSecret)
    .map(function(b) { return ('0' + (b & 0xFF).toString(16)).slice(-2); })
    .join('');
  return 'HMAC-SHA256 apiKey=' + apiKey + ', date=' + date + ', salt=' + salt + ', signature=' + signature;
}

/* ───────────────────────────────────────────
   알림톡 발송
─────────────────────────────────────────── */
function sendAlimtalk(to, templateId, variables) {
  var pfId    = PropertiesService.getScriptProperties().getProperty('SOLAPI_PF_ID');
  var payload = {
    message: {
      to: String(to).replace(/[^0-9]/g, ''),
      kakaoOptions: { pfId: pfId, templateId: templateId, variables: variables }
    }
  };
  var res = UrlFetchApp.fetch('https://api.solapi.com/messages/v4/send', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: getSolapiAuthHeader() },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  Logger.log('알림톡 응답: ' + res.getContentText());
  return res;
}

/* ───────────────────────────────────────────
   편집 트리거 — 발송 드롭박스 "발송하기" 선택 시 알림톡 발송
   · 신청 내역 J열(10) → 결제링크 알림톡
   · 작업 내역 J열(10) → 완료 알림톡
   ⚠️ 함수명을 'onEdit'으로 두면 권한없는 단순 트리거로도 자동 실행돼
      UrlFetch(SOLAPI)가 막힌다. 설치형 전용 이름(handleSheetEdit) 사용.
─────────────────────────────────────────── */
function handleSheetEdit(e) {
  var sheet     = e.range.getSheet();
  var sheetName = sheet.getName();
  var col       = e.range.getColumn();
  var row       = e.range.getRow();

  if (row < 2) return;

  if (sheetName === '신청 내역' && col === 10) {
    handlePaymentSend(e, sheet, row);
  } else if (sheetName === '신청 내역' && col === 9) {
    handlePaymentComplete(e, sheet, row);
  } else if (sheetName === '작업 내역' && col === 10) {
    handleCompleteSend(e, sheet, row);
  }
}

/* 신청 내역 I열(9): 결제완료일 입력 시 행 노랑 + 결제완료 알림메일 발송 */
function handlePaymentComplete(e, sheet, row) {
  var paid = e.range.getValue();
  // 행 배경: 결제완료일 있으면 노랑, 비우면 흰색 복귀
  sheet.getRange(row, 1, 1, 11).setBackground(paid ? ROW_BG_PAID : ROW_BG_NONE);
  if (!paid) return;  // I열 비우면 메일 안 보냄
  notifyBillitourPaymentComplete_(sheet, row, e.range.getDisplayValue());
}

/* 결제완료 알림메일 — handleSheetEdit / CS앱 setPaymentDate 공용(e 비의존) */
function notifyBillitourPaymentComplete_(sheet, row, displayDate) {
  try {
    var rowData = sheet.getRange(row, 1, 1, 11).getValues()[0];
    var name    = String(rowData[1] || '');   // B 이름
    var phone   = String(rowData[2] || '');    // C 연락처
    var branch  = String(rowData[4] || '');    // E 지점명
    var tourUrl = String(rowData[3] || '');    // D 빌리투어URL
    var product = String(rowData[6] || '');    // G 상품선택

    var NOTIFY_EMAIL = getSettings().notifyEmails || 'archoit94@neoflat.net';
    var subject = '[빌리투어] 결제 완료 — ' + name + ' / ' + product;
    var body = [
      '결제가 완료 처리됐어요.',
      '',
      '결제완료일: ' + displayDate,
      '상품: ' + product,
      '이름: ' + name,
      '전화번호: ' + phone,
      '지점명: ' + branch,
      '빌리투어 URL: ' + tourUrl,
      '',
      '▶ 신청 내역 확인: https://docs.google.com/spreadsheets/d/' + SPREADSHEET_ID,
    ].join('\n');
    MailApp.sendEmail(NOTIFY_EMAIL, subject, body);
  } catch(mailErr) {
    Logger.log('결제완료 알림메일 실패: ' + mailErr);
  }
}

/* 신청 내역 J열(10): 결제링크 알림톡 발송 / K열(11) 발송시간 */
function handlePaymentSend(e, sheet, row) {
  if (String(e.range.getValue()).trim() !== '발송하기') return;

  // K열(발송시간)이 이미 기록돼 있으면 재발송 안 함
  if (sheet.getRange(row, 11).getValue()) {
    e.range.setValue('발송완료');
    return;
  }

  var rowData = sheet.getRange(row, 1, 1, 11).getValues()[0];
  var phone   = String(rowData[2]).replace(/[^0-9]/g, '');  // C 연락처
  var name    = String(rowData[1] || '').trim();            // B 이름
  var product    = String(rowData[6] || '').trim();         // G 상품선택 (글로벌재구매/숏츠단건)
  var isShorts   = product === '숏츠단건';
  var templateId = isShorts ? TEMPLATE_PAYMENT_SHORTS : TEMPLATE_PAYMENT_GLOBAL;  // 결제링크는 템플릿 버튼에 박힘

  try {
    var res = sendAlimtalk(phone, templateId, { '#{신청자}': name });
    var code = res.getResponseCode();
    var body = JSON.parse(res.getContentText() || '{}');
    if (code !== 200 || (body.statusCode && body.statusCode !== '2000')) {
      throw new Error('HTTP ' + code + ' / ' + (body.statusMessage || res.getContentText()));
    }
    sheet.getRange(row, 11).setValue(
      Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss')
    );
    sheet.getRange(row, 10).setValue('발송완료');
    e.range.clearNote();
  } catch (err) {
    Logger.log('결제링크 알림톡 실패: ' + err);
    e.range.setValue('발송대기');
    e.range.setNote('발송오류: ' + err + ' (' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'HH:mm:ss') + ')');
  }
}

/* 작업 내역 J열(10): 완료 알림톡 발송 (결과물 URL + 완료일 입력 시에만) / K열(11) 발송시간 */
function handleCompleteSend(e, sheet, row) {
  if (String(e.range.getValue()).trim() !== '발송하기') return;

  // K열(발송시간)이 이미 기록돼 있으면 재발송 안 함
  if (sheet.getRange(row, 11).getValue()) {
    e.range.setValue('발송완료');
    return;
  }

  var rowData   = sheet.getRange(row, 1, 1, 11).getValues()[0];
  var resultUrl = String(rowData[7] || '').trim();   // H 결과물 URL
  var doneDate  = rowData[8];                          // I 완료일

  // 결과물 URL + 완료일 둘 다 채워져야 발송
  if (!resultUrl || !doneDate) {
    e.range.setValue('발송대기');
    e.range.setNote('반려: 결과물URL=' + (resultUrl ? 'O' : '비었음') +
                    ' / 완료일=' + (doneDate ? 'O' : '비었음') +
                    ' (' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'HH:mm:ss') + ')');
    return;
  }

  var phone      = String(rowData[2]).replace(/[^0-9]/g, ''); // C 연락처
  var name       = String(rowData[1] || '').trim();           // B 이름
  var product    = String(rowData[6] || '').trim();           // G 상품 (글로벌재구매/숏츠단건)
  // 결과물 URL: 글로벌=유튜브, 숏츠=인스타(릴스) — 상품별 템플릿 분기
  var templateId = product === '숏츠단건' ? TEMPLATE_COMPLETE_SHORTS : TEMPLATE_COMPLETE_GLOBAL;

  try {
    var res = sendAlimtalk(phone, templateId, { '#{신청자}': name, '#{결과물}': resultUrl });
    var code = res.getResponseCode();
    var body = JSON.parse(res.getContentText() || '{}');
    if (code !== 200 || (body.statusCode && body.statusCode !== '2000')) {
      throw new Error('HTTP ' + code + ' / ' + (body.statusMessage || res.getContentText()));
    }
    sheet.getRange(row, 11).setValue(
      Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss')
    );
    sheet.getRange(row, 10).setValue('발송완료');
    e.range.clearNote();
    markApplyRowDone(rowData);  // 매칭 신청내역 행 → 주황(발행완료)
  } catch (err) {
    Logger.log('완료 알림톡 실패: ' + err);
    e.range.setValue('발송대기');
    e.range.setNote('발송오류: ' + err + ' (' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'HH:mm:ss') + ')');
  }
}

/* ───────────────────────────────────────────
   발송 드롭박스 + 조건부 색상 설정 (수동 실행)
   · 신청 내역: J열(10) 결제링크 발송 / G열(7) 상품 색상
   · 작업 내역: J열(10) 완료알림 발송 / G열(7) 상품 색상
─────────────────────────────────────────── */
function setupDropdowns() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  var apply = ss.getSheetByName('신청 내역');
  if (apply) {
    applyStatusDropdown(apply, 10);
    applyProductColors(apply, 7);
  }

  var work = ss.getSheetByName('작업 내역');
  if (work) {
    applyStatusDropdown(work, 10);
    applyProductColors(work, 7);
  }
  Logger.log('드롭박스 + 색상 설정 완료');
}

/* 상품 글자색 구분 (글로벌재구매=네이비 / 숏츠단건=골드) — G열.
   배경은 비워서 행 상태색(흰/노랑/주황)이 G열 배경도 함께 덮도록 함 */
function applyProductColors(sheet, col) {
  var range = sheet.getRange(2, col, 1000, 1);

  var existing = sheet.getConditionalFormatRules().filter(function(r) {
    return r.getRanges().every(function(rng) { return rng.getColumn() !== col; });
  });
  var rules = [
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('글로벌재구매')
      .setFontColor('#1A3A6B').setBold(true).setRanges([range]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('숏츠단건')
      .setFontColor('#B8860B').setBold(true).setRanges([range]).build()
  ];
  sheet.setConditionalFormatRules(existing.concat(rules));
}

/* ───────────────────────────────────────────
   행 상태 배경색 (신청 내역만)
   · 흰(#FFFFFF)   = 신청완료(기본)
   · 노랑(#FFF2CC) = 결제완료 (결제완료일 I열 입력)
   · 주황(#FCE5CD) = 발행완료 (작업내역 완료알림 발송완료 → 매칭 행)
─────────────────────────────────────────── */
var ROW_BG_PAID = '#FFE599';   // 연한 노랑 2 (결제완료)
var ROW_BG_DONE = '#E69318';   // 진한 주황색 1 (발행완료)
var ROW_BG_NONE = '#FFFFFF';   // 흰 (신청완료)

/* 작업내역 완료알림 발송완료 시 → 매칭되는 신청내역 행을 주황으로
   (빌리투어 URL + 연락처로 매칭) */
function markApplyRowDone(workRowData) {
  var url   = String(workRowData[3] || '').trim().toLowerCase();   // D 빌리투어URL
  var phone = String(workRowData[2] || '').replace(/[^0-9]/g, ''); // C 연락처
  if (!url) return;

  var apply = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName('신청 내역');
  var last  = apply.getLastRow();
  if (last < 2) return;

  var data = apply.getRange(2, 1, last - 1, 11).getValues();  // A~K
  for (var i = 0; i < data.length; i++) {
    var rUrl   = String(data[i][3] || '').trim().toLowerCase();   // D
    var rPhone = String(data[i][2] || '').replace(/[^0-9]/g, ''); // C
    if (rUrl === url && rPhone === phone) {
      apply.getRange(i + 2, 1, 1, 11).setBackground(ROW_BG_DONE);
      return;
    }
  }
}

/* 신청 내역 기존 행 색 일괄 정리 (수동 실행 — 과거 데이터 소급 적용) */
function recolorApplySheet() {
  var ss    = SpreadsheetApp.openById(SPREADSHEET_ID);
  var apply = ss.getSheetByName('신청 내역');
  var work  = ss.getSheetByName('작업 내역');
  var last  = apply.getLastRow();
  if (last < 2) return;

  // 작업내역 발송완료 건(J열=발송완료)의 URL+연락처 집합
  var doneSet = {};
  if (work && work.getLastRow() >= 2) {
    var w = work.getRange(2, 1, work.getLastRow() - 1, 11).getValues();
    for (var j = 0; j < w.length; j++) {
      if (String(w[j][9] || '').trim() === '발송완료') {  // J 완료알림 발송
        doneSet[matchKey(w[j][3], w[j][2])] = true;
      }
    }
  }

  var a = apply.getRange(2, 1, last - 1, 11).getValues();
  for (var i = 0; i < a.length; i++) {
    var bg = ROW_BG_NONE;
    if (doneSet[matchKey(a[i][3], a[i][2])]) bg = ROW_BG_DONE;  // 주황 우선
    else if (a[i][8])                        bg = ROW_BG_PAID;  // I 결제완료일 → 노랑
    apply.getRange(i + 2, 1, 1, 11).setBackground(bg);
  }
  Logger.log('신청 내역 행 색 일괄 정리 완료');
}

function matchKey(url, phone) {
  return String(url || '').trim().toLowerCase() + '|' + String(phone || '').replace(/[^0-9]/g, '');
}

/* 발송 상태(발송대기/발송하기/발송완료) 드롭박스 + 색상 */
function applyStatusDropdown(sheet, col) {
  var range = sheet.getRange(2, col, 1000, 1);
  range.clearDataValidations();
  range.setDataValidation(
    SpreadsheetApp.newDataValidation()
      .requireValueInList(['발송대기', '발송하기'], false).build()
  );

  // 해당 열 외 기존 조건부 서식 유지
  var existing = sheet.getConditionalFormatRules().filter(function(r) {
    return r.getRanges().every(function(rng) { return rng.getColumn() !== col; });
  });
  var newRules = [
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('발송대기')
      .setBackground('#F5F5F5').setFontColor('#9E9E9E').setRanges([range]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('발송하기')
      .setBackground('#FFF8E1').setFontColor('#F57F17').setRanges([range]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('발송완료')
      .setBackground('#E8F5E9').setFontColor('#388E3C').setRanges([range]).build()
  ];
  sheet.setConditionalFormatRules(existing.concat(newRules));
}

/* ───────────────────────────────────────────
   시트 초기 생성 — 배포 후 최초 1회 수동 실행
   설정 / 신청 내역 / 작업 내역 시트 + 헤더 + 드롭박스
─────────────────────────────────────────── */
function setupSheets() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  ensureSheet(ss, '설정');
  ensureSheet(ss, '신청 내역');
  ensureSheet(ss, '작업 내역');

  // 설정 시트 기본값 (비어있을 때만)
  var s = ss.getSheetByName('설정');
  if (String(s.getRange(1, 1).getValue()).trim() === '') {
    // A열은 라벨(표시용) — 코드는 행 위치와 B열 값만 읽으므로 한글 라벨 OK
    s.getRange(1, 1, 4, 2).setValues([
      ['활성화(ON/OFF)', 'ON'],
      ['시작일', ''],
      ['종료일', ''],
      ['알림 이메일', 'archoit94@neoflat.net']
    ]);
  }

  // 신청 내역 헤더 — 신청폼 입력 순서
  var apply = ss.getSheetByName('신청 내역');
  if (apply.getLastRow() === 0) {
    apply.appendRow(['신청일시', '이름', '연락처', '빌리투어 URL', '지점명', '지점주소',
                     '상품 선택', '추가 요청사항', '결제완료일',
                     '결제링크 발송', '발송시간']);
    apply.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#f0f0f0');
  }

  // 작업 내역 헤더 — 신청내역과 동일 순서
  var work = ss.getSheetByName('작업 내역');
  if (work.getLastRow() === 0) {
    work.appendRow(['신청일시', '이름', '연락처', '빌리투어 URL', '지점명', '지점주소',
                    '상품', '결과물 URL', '완료일',
                    '완료알림 발송', '발송시간']);
    work.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#f0f0f0');
  }

  setupDropdowns();
  Logger.log('시트 초기화 완료');
}

function ensureSheet(ss, name) {
  if (!ss.getSheetByName(name)) ss.insertSheet(name);
}

/* ───────────────────────────────────────────
   컬럼 구조 변경 시 — 데이터 시트 초기화 후 재생성 (수동 실행)
   ⚠️ '신청 내역' / '작업 내역'의 모든 행·서식을 지웁니다. (설정 시트는 보존)
   기존 신청 데이터가 없을 때만 사용하세요.
─────────────────────────────────────────── */
function resetDataSheets() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  ['신청 내역', '작업 내역'].forEach(function(name) {
    var sh = ss.getSheetByName(name);
    if (sh) {
      sh.clear();
      sh.clearConditionalFormatRules();
      sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).clearDataValidations();
    }
  });
  setupSheets();   // 새 헤더 + 드롭박스 재생성
  Logger.log('데이터 시트 초기화 + 재생성 완료');
}

/* ───────────────────────────────────────────
   GAS 웹앱 엔드포인트
─────────────────────────────────────────── */
function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify({ status: 'ok' }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents);
    var action  = payload.action;
    var result;

    if (action === 'checkAccess') {
      var access = checkAccess();
      var cfg    = getSettings();
      result = {
        ok:        access.ok,
        reason:    access.reason || '',
        startDate: cfg.startDate ? Utilities.formatDate(cfg.startDate, 'Asia/Seoul', 'yyyy.MM.dd') : '',
        endDate:   cfg.endDate   ? Utilities.formatDate(cfg.endDate,   'Asia/Seoul', 'yyyy.MM.dd') : ''
      };
    } else if (action === 'submitForm') {
      result = submitForm(payload);
    } else if (action === 'ytInfo') {
      result = getYoutubeInfo(payload.url);
    } else if (action === 'resolvePlace') {
      result = resolvePlace(payload.url);
    } else if (action === 'listRequests') {
      result = listRequests(payload.token);
    } else if (action === 'sendPaymentLink') {
      result = sendPaymentLink(payload.token, payload.row);
    } else if (action === 'setPaymentDate') {
      result = setPaymentDate(payload.token, payload.row, payload.date);
    } else {
      result = { error: 'Unknown action: ' + action };
    }
  } catch (err) {
    result = { error: err.toString() };
  }

  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ───────────────────────────────────────────
   설치형 트리거 등록 — 최초 1회 수동 실행
   (기존 onEdit 트리거가 있으면 함께 제거 후 handleSheetEdit로 재등록)
─────────────────────────────────────────── */
function setupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    var fn = t.getHandlerFunction();
    if (fn === 'onEdit' || fn === 'handleSheetEdit') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('handleSheetEdit')
    .forSpreadsheet(SpreadsheetApp.openById(SPREADSHEET_ID))
    .onEdit()
    .create();
}

/* ───────────────────────────────────────────
   스프레드시트 연결 테스트
─────────────────────────────────────────── */
function testAuth() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  Logger.log(ss.getName());
}

/* ───────────────────────────────────────────
   발송 진단 — 편집기에서 직접 실행
   사용법: 아래 MY_PHONE 를 본인(테스트) 번호로 바꾼 뒤 testSend 실행 → 로그 확인
─────────────────────────────────────────── */
function testSend() {
  var MY_PHONE = '01000000000';  // ← 테스트 받을 번호로 교체

  var p = PropertiesService.getScriptProperties();
  Logger.log('SOLAPI_API_KEY: '    + (p.getProperty('SOLAPI_API_KEY')    ? '설정됨' : '❌ 없음'));
  Logger.log('SOLAPI_API_SECRET: ' + (p.getProperty('SOLAPI_API_SECRET') ? '설정됨' : '❌ 없음'));
  Logger.log('SOLAPI_PF_ID: '      + (p.getProperty('SOLAPI_PF_ID')      ? '설정됨' : '❌ 없음'));

  if (MY_PHONE === '01000000000') {
    Logger.log('⚠️ MY_PHONE 을 본인 번호로 바꾼 뒤 다시 실행하세요.');
    return;
  }
  var res = sendAlimtalk(MY_PHONE, TEMPLATE_PAYMENT_GLOBAL, { '#{신청자}': '테스트' });
  Logger.log('HTTP ' + res.getResponseCode());
  Logger.log('SOLAPI 응답: ' + res.getContentText());
}

/* ═══════════════════════════════════════════════════════════
   CS 도움앱 — 신규 요청 인박스 중계 (listRequests / sendPaymentLink / setPaymentDate)
   신청 내역(11열): A신청일시 B이름 C연락처 D빌리투어URL E지점명 F지점주소
                    G상품선택 H추가요청 I결제완료일 J결제링크발송 K발송시간
   공유 토큰(Script Property INBOX_TOKEN) 검증. 연락처(C)는 응답에서 제외.
═══════════════════════════════════════════════════════════ */

function checkInboxToken_(token) {
  var t = PropertiesService.getScriptProperties().getProperty('INBOX_TOKEN');
  return !!t && token === t;
}

function fmtDateTime_(v) {
  if (!v) return '';
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
  return String(v);
}
function fmtDate_(v) {
  if (!v) return '';
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd');
  return String(v);
}

// 신청 내역(11열) → 연락처(C,3번째) 제외 목록. 결제완료일(I,9)로 paid 판정.
function listRequests(token) {
  if (!checkInboxToken_(token)) return { error: 'unauthorized' };
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sheet = ss.getSheetByName('신청 내역');
  var lastRow = sheet.getLastRow();
  var items = [];
  if (lastRow >= 2) {
    var data = sheet.getRange(2, 1, lastRow - 1, 11).getValues();
    for (var i = 0; i < data.length; i++) {
      var r = data[i];
      if (!String(r[2] || '').trim()) continue; // 연락처(C) 빈 행=공지 등 → 제외
      var paidVal = r[8]; // I 결제완료일
      items.push({
        row: i + 2,
        신청일시: fmtDateTime_(r[0]),
        paid: !!paidVal,
        paidDate: fmtDate_(paidVal),
        paidDateISO: fmtDate_(paidVal),
        이름: String(r[1] || ''),
        // 연락처 r[2] 제외(PII)
        빌리투어URL: String(r[3] || ''),
        지점명: String(r[4] || ''),
        지점주소: String(r[5] || ''),
        상품선택: String(r[6] || ''),
        추가요청: String(r[7] || ''),
        발송상태: String(r[9] || '') // J 결제링크 발송
      });
    }
  }
  return { sheetUrl: 'https://docs.google.com/spreadsheets/d/' + SPREADSHEET_ID, items: items };
}

// 결제요청 알림톡(상품별 템플릿) 발송 + J='발송완료'·K=발송시간. K열 있으면 재발송 가드.
function sendPaymentLink(token, row) {
  if (!checkInboxToken_(token)) return { error: 'unauthorized' };
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sheet = ss.getSheetByName('신청 내역');
  if (row < 2 || row > sheet.getLastRow()) return { error: 'invalid_row' };

  // K열(11, 발송시간)이 이미 기록돼 있으면 재발송 안 함
  if (sheet.getRange(row, 11).getValue()) return { ok: true, already: true };

  var rowData = sheet.getRange(row, 1, 1, 11).getValues()[0];
  var phone   = String(rowData[2] || '');         // C 연락처
  var name    = String(rowData[1] || '').trim();  // B 이름
  var product = String(rowData[6] || '').trim();  // G 상품선택
  if (!phone) return { error: 'no_phone' };

  var isShorts   = product === '숏츠단건';
  var templateId = isShorts ? TEMPLATE_PAYMENT_SHORTS : TEMPLATE_PAYMENT_GLOBAL;
  try {
    var res = sendAlimtalk(phone, templateId, { '#{신청자}': name });
    var code = res.getResponseCode();
    var body = JSON.parse(res.getContentText() || '{}');
    if (code !== 200 || (body.statusCode && body.statusCode !== '2000')) {
      throw new Error('HTTP ' + code + ' / ' + (body.statusMessage || res.getContentText()));
    }
    sheet.getRange(row, 11).setValue(Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss'));
    sheet.getRange(row, 10).setValue('발송완료');
    return { ok: true };
  } catch (e) {
    return { error: String(e) };
  }
}

// 결제완료일(I) 기입/취소. 프로그래밍 setValue는 트리거 미발동 → 행색·메일 직접 처리.
function setPaymentDate(token, row, date) {
  if (!checkInboxToken_(token)) return { error: 'unauthorized' };
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sheet = ss.getSheetByName('신청 내역');
  if (row < 2 || row > sheet.getLastRow()) return { error: 'invalid_row' };

  if (!date) {
    sheet.getRange(row, 9).clearContent(); // I열 취소
    sheet.getRange(row, 1, 1, 11).setBackground(ROW_BG_NONE);
    return { ok: true };
  }
  var d = new Date(date); // 'yyyy-MM-dd'
  sheet.getRange(row, 9).setValue(d);
  sheet.getRange(row, 1, 1, 11).setBackground(ROW_BG_PAID); // handlePaymentComplete와 동일 노랑
  try {
    notifyBillitourPaymentComplete_(sheet, row, Utilities.formatDate(d, 'Asia/Seoul', 'yyyy-MM-dd'));
  } catch (e) {
    Logger.log('결제완료 후속작업 실패: ' + e);
  }
  return { ok: true };
}
