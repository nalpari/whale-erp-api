import { randomBytes } from 'node:crypto';

/** 지도에 그릴 점포 — 서버가 읽은 값만 넣는다(주소로 받은 값은 넣지 않는다). */
export type StoreMapPoint = {
  name: string;
  latitude: number;
  longitude: number;
};

/**
 * 지도 조작 — 앱의 지도 창은 끌어내려 닫으므로 지도 끌기 · 확대를 막는다(2026-12-30, 바뀔 수 있음).
 * 두 번 탭 확대는 setZoomable 로 막히지 않아 disableDoubleClickZoom 을 따로 준다.
 * 지도를 움직이고 싶은 고객은 창의 [카카오맵에서 보기]로 간다.
 */
const MAP_OPTIONS = {
  level: 3,
  draggable: false,
  zoomable: false,
  disableDoubleClickZoom: true,
};

/** 지도 타일 한 장의 크기(px). 이보다 작은 그림(마커 · 로고)은 타일로 세지 않는다. */
const TILE_PX = 256;

/** 첫 타일을 받고 이만큼(ms) 지나면 나머지 타일이 매달려 있어도 다 그린 것으로 본다. 앱의 시간 초과(10초)보다 짧게. */
const SETTLE_MS = 3000;

/** 카카오 SDK · 그것이 더 부르는 스크립트 · 지도 타일. sdk.js 는 kakaocdn.net 의 kakao.js · 타일을 부른다(2026-12-31 확인). 막힌 것이 더 나오면 여기에만 더한다. */
const KAKAO_SCRIPTS =
  'https://dapi.kakao.com https://*.daumcdn.net https://*.kakaocdn.net';
const KAKAO_IMAGES =
  'https://*.daumcdn.net https://*.kakaocdn.net https://*.kakao.com data:';

/** `<script type="application/json">` 안에서 태그 · 줄 끝으로 읽히지 않게 바꾼다. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/**
 * 앱의 지도 창(웹뷰)이 여는 페이지. 다 그리면 `MapSheet.postMessage('ready')`, 그 전에 스크립트를 불러오지 못하거나
 * 오류가 나면 `'error'` — 둘 중 먼저 생긴 것 하나만 알린다. 그 밖(응답 없음)은 앱의 시간 초과가 실패로 본다.
 * 「다 그림」은 타일을 모두 받은 때(tilesloaded)다. 타일 일부가 실패하면 tilesloaded 가 오지 않으므로(SDK 는 load 만 센다)
 * 지도 · 마커를 그렸고 타일을 한 장이라도 받았으면, 실패한 타일이 있을 때 곧바로, 응답 없이 매달린 타일이 있으면
 * 첫 타일 뒤 SETTLE_MS 가 지나서 다 그린 것으로 본다. 한 장도 못 받으면 알리지 않아 앱이 실패로 본다.
 * 고객 위치는 쓰지 않는다(PL MBR-46) — geolocation 을 부르지 않는다.
 */
export function storeMapPage(
  point: StoreMapPoint,
  appKey: string,
): { html: string; csp: string } {
  const nonce = randomBytes(16).toString('base64');
  const sdk = `https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&appkey=${encodeURIComponent(appKey)}`;
  const html = `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>점포 위치</title>
<style>html,body,#map{margin:0;width:100%;height:100%}
.name{margin-bottom:44px;padding:8px 12px;border-radius:100px;background:rgba(17,17,17,.8);color:#fff;font:500 14px/1.4 sans-serif;white-space:nowrap}</style>
</head><body><div id="map"></div>
<script type="application/json" id="store">${jsonForScript({ ...point, options: MAP_OPTIONS })}</script>
<script nonce="${nonce}">
var told=false,drawn=false,tileOk=false,tileBad=false,wait=null;
function tell(m){if(told)return;told=true;if(window.MapSheet)window.MapSheet.postMessage(m)}
function settle(){if(!drawn||!tileOk)return;if(tileBad)tell('ready');else if(!wait)wait=setTimeout(function(){tell('ready')},${SETTLE_MS})}
// 스크립트를 불러오지 못한 것(capture)과 그리다 난 오류를 받는다. 그림 하나의 실패는 지도 실패가 아니다
window.addEventListener('error',function(e){var g=e.target&&e.target.tagName;if(g==='IMG'){tileBad=true;settle();return}if(g&&g!=='SCRIPT')return;tell('error')},true);
// 그림의 load 는 window 까지 오지 않아 document 에서 받는다
document.addEventListener('load',function(e){var i=e.target;if(i&&i.tagName==='IMG'&&i.naturalWidth>=${TILE_PX}){tileOk=true;settle()}},true);
function draw(){
  var s=JSON.parse(document.getElementById('store').textContent);
  var at=new kakao.maps.LatLng(s.latitude,s.longitude);
  var map=new kakao.maps.Map(document.getElementById('map'),{center:at,level:s.options.level,draggable:s.options.draggable,disableDoubleClickZoom:s.options.disableDoubleClickZoom});
  map.setZoomable(s.options.zoomable);
  new kakao.maps.Marker({map:map,position:at});
  var name=document.createElement('div');name.className='name';name.textContent=s.name;
  new kakao.maps.CustomOverlay({map:map,position:at,content:name,yAnchor:1});
  kakao.maps.event.addListener(map,'tilesloaded',function(){tell('ready')});
  drawn=true;settle();
}
var sdk=document.createElement('script');
sdk.src=${jsonForScript(sdk)};
sdk.onload=function(){kakao.maps.load(draw)};
sdk.onerror=function(){tell('error')};
document.head.appendChild(sdk);
</script></body></html>`;
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' ${KAKAO_SCRIPTS}`,
    `img-src ${KAKAO_IMAGES}`,
    // SDK 가 지도 요소에 style 을 붙인다
    "style-src 'unsafe-inline'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return { html, csp };
}
