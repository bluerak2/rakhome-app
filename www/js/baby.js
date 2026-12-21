// 🍼 육아수첩 · 육아일기 (준비 단계 기본 접힘 · 홈 보조 서랍에서만 접근 · 부부 공유)
// 아기 기본 정보(D-day/개월수) · 사진 육아일기(WebP 압축 로컬 저장) · 성장 기록 · 수유/수면/기저귀 빠른 기록 · 예방접종/검진 체크리스트
import { esc, todayKST, uid, textOrNull, numOrNull, prettyDate, diffDays, processImageSquare, isLikelyImageFile, photoErrorMessage, addDays, dateInputHTML, timeInputHTML } from './util.js';
import { openSheet, closeSheet, toast } from './ui.js';
import { iconSvg } from './icons.js';

export const BABY_TAGS = ['일상', '첫 웃음', '뒤집기', '첫 이유식', '첫 걸음', '병원', '예방접종', '외출', '수면', '기념일'];
export const BABY_QUICK = ['수유(모유)', '수유(분유)', '수면', '기저귀', '체온'];
export const BABY_VACCINES = [
  ['출생 직후', 'BCG(결핵) · B형간염 1차'],
  ['1개월', 'B형간염 2차'],
  ['2개월', 'DTaP 1차 · 폴리오 1차 · b형헤모필루스 1차 · 폐렴구균 1차 · 로타바이러스 1차'],
  ['4개월', 'DTaP 2차 · 폴리오 2차 · b형헤모필루스 2차 · 폐렴구균 2차 · 로타바이러스 2차'],
  ['6개월', 'DTaP 3차 · 폴리오 3차 · b형헤모필루스 3차 · 폐렴구균 3차'],
  ['12개월', 'MMR 1차 · 수두 1차 · A형간염 1차 · 폐렴구균 4차'],
  ['18개월', 'DTaP 4차 · b형헤모필루스 4차 · A형간염 2차'],
  ['24~35개월', '일본뇌염(불활성화) 1~2차 · 독감(생후 6개월~) 매년'],
  ['36개월', 'DTaP 5차 · 폴리오 4차 · MMR 2차 · 일본뇌염 3차'],
  ['만 4~6세', 'DTaP 6차 · 폴리오 5차 · MMR 3차(필요 시) · 일본뇌염 4차'],
  ['만 11~12세', 'HPV(인유두종) 1~2차 · Tdap · 일본뇌염 5차'],
  ['영유아 건강검진 1차', '출생 ~ 14일 (질병관리청 발달 단계 확인)'],
  ['영유아 건강검진 2차', '4~6개월'],
  ['영유아 건강검진 3차', '9~12개월'],
  ['영유아 건강검진 4차', '18~24개월'],
  ['영유아 건강검진 5차', '30~36개월'],
  ['영유아 건강검진 6차', '42~48개월'],
  ['영유아 건강검진 7차', '54~60개월'],
  ['영유아 건강검진 8차', '66~71개월'],
];

function store() { return window.__rakhome.store; }
export function ensureBaby(state) {
  state.baby_journal = state.baby_journal || {};
  const b = state.baby_journal;
  b.baby = b.baby || { name: null, due_date: null, birth_date: null, memo: null };
  for (const k of ['diaries', 'growth', 'quick_logs', 'vaccines']) if (!Array.isArray(b[k])) b[k] = [];
  return b;
}
export function babyAgeInfo(baby, today) {
  if (!baby) return null;
  if (baby.birth_date) {
    const days = diffDays(baby.birth_date, today);
    const totalMonths = (() => { const b = new Date(baby.birth_date + 'T00:00:00Z'); const t = new Date(today + 'T00:00:00Z'); let m = (t.getUTCFullYear() - b.getUTCFullYear()) * 12 + (t.getUTCMonth() - b.getUTCMonth()); if (t.getUTCDate() < b.getUTCDate()) m -= 1; return Math.max(0, m); })();
    return { mode: 'born', days, months: totalMonths, label: days >= 0 ? `D+${days} · 만 ${Math.floor(totalMonths / 12)}세 ${totalMonths % 12}개월` : `출생 예정 D-${Math.abs(days)}` };
  }
  if (baby.due_date) {
    const d = diffDays(today, baby.due_date);
    return { mode: 'due', days: d, label: d >= 0 ? `출생예정 D-${d}` : `출생예정일 +${Math.abs(d)}일` };
  }
  return { mode: 'none', label: '출생일·예정일 미입력' };
}

let tab = 'diary'; let newPhoto = null; let infoOpen = false;
let guideData = null; let guideStage = null; let guideGender = 'common';
export function getParentingGuide() { return guideData; }
export async function loadParentingGuide() {
  if (guideData) return guideData;
  try { const r = await fetch('./data/parenting_guide_ko.json', { cache: 'no-cache' }); if (r.ok) guideData = await r.json(); } catch (e) { console.warn('[rakhome] parenting guide load failed', e); }
  if (!guideData) guideData = { stages: [], situations: [], official_links: [], disclaimer: '' };
  return guideData;
}
export function autoStageForBaby(baby, today) {
  if (!baby) return 'prep';
  if (baby.birth_date) {
    const months = (() => { const b = new Date(baby.birth_date + 'T00:00:00Z'); const t = new Date(today + 'T00:00:00Z'); let m = (t.getUTCFullYear() - b.getUTCFullYear()) * 12 + (t.getUTCMonth() - b.getUTCMonth()); if (t.getUTCDate() < b.getUTCDate()) m -= 1; return m; })();
    if (months < 4) return 'm0-3'; if (months < 7) return 'm4-6'; if (months < 13) return 'm7-12'; if (months < 25) return 'm13-24'; if (months < 49) return 'y2-4'; return 'y5-7';
  }
  if (baby.due_date) { const d = diffDays(today, baby.due_date); if (d > 0) return 'prep'; return d >= -90 ? 'm0-3' : d >= -180 ? 'm4-6' : 'm7-12'; }
  return 'prep';
}

export async function openBabyJournalSheet() {
  await loadParentingGuide();
  const paint = (sheet) => {
    const st = store(); const b = ensureBaby(st.state); const today = todayKST();
    const info = babyAgeInfo(b.baby, today);
    const tabBtn = (k, l) => `<button type="button" class="${tab === k ? 'active' : ''}" data-bj-tab="${k}">${l}</button>`;
    let body = '';
    if (tab === 'diary') {
      body = `<div class="stack">
        <div class="row between"><span class="small muted">사진은 이 기기에만 압축 저장돼요</span><button type="button" class="btn primary sq" data-bj-diary-new>+ 육아일기</button></div>
        ${b.diaries.slice().sort((x, y) => (y.date || '').localeCompare(x.date || '')).map(d => `<div class="card tight">
          ${d.photo ? `<img src="${esc(d.photo)}" alt="육아일기 사진" style="width:100%;max-height:220px;object-fit:cover;border-radius:8px;margin-bottom:6px">` : ''}
          <div class="row between wrap" style="gap:6px"><span class="bold small">${esc(d.title || '육아일기')}</span><span class="tiny muted">${esc(d.date)} ${d.tags && d.tags.length ? '· ' + d.tags.map(t => '#' + esc(t)).join(' ') : ''}</span></div>
          ${d.content ? `<div class="small mt4" style="white-space:pre-wrap">${esc(d.content)}</div>` : ''}
          <div class="row mt4"><button type="button" class="link-btn danger-link" data-bj-del-diary="${esc(d.id)}">삭제</button></div>
        </div>`).join('') || '<div class="empty">아직 육아일기가 없어요 — [+ 육아일기]로 첫 기록을 남겨 보세요</div>'}
      </div>`;
    } else if (tab === 'growth') {
      body = `<div class="stack">
        <div class="form-grid">
          <div class="field"><label for="bg-date">날짜</label>${dateInputHTML('bg-date', today, { label: '날짜' })}</div>
          <div class="field"><label for="bg-h">키(cm)</label><input class="input" id="bg-h" inputmode="decimal" placeholder="예: 52.5"></div>
          <div class="field"><label for="bg-w">몸무게(kg)</label><input class="input" id="bg-w" inputmode="decimal" placeholder="예: 3.6"></div>
          <div class="field"><label for="bg-head">머리둘레(cm)</label><input class="input" id="bg-head" inputmode="decimal" placeholder="예: 35"></div>
        </div>
        <button type="button" class="btn primary sq" data-bj-growth-save>성장 기록 저장</button>
        <div class="card tight">${b.growth.slice().sort((x, y) => (y.date || '').localeCompare(x.date || '')).map(g => `<div class="row between" style="padding:4px 0;font-size:13px"><span class="bold">${esc(g.date)}</span><span class="num">키 ${g.height != null ? esc(String(g.height)) + 'cm' : '—'} · 몸무게 ${g.weight != null ? esc(String(g.weight)) + 'kg' : '—'} · 머리 ${g.head != null ? esc(String(g.head)) + 'cm' : '—'}</span></div>`).join('') || '<div class="tiny muted">성장 기록이 없어요</div>'}</div>
      </div>`;
    } else if (tab === 'quick') {
      body = `<div class="stack">
        <div class="form-grid">
          <div class="field"><label for="bq-type">종류</label><select class="input" id="bq-type">${BABY_QUICK.map(q => `<option>${q}</option>`).join('')}</select></div>
          <div class="field"><label for="bq-time">시간</label>${timeInputHTML('bq-time', new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16), { label: '시간' })}</div>
          <div class="field full"><label for="bq-memo">메모</label><input class="input" id="bq-memo" placeholder="예: 120ml / 좌측 15분 / 대변 정상"></div>
        </div>
        <button type="button" class="btn primary sq" data-bj-quick-save>빠른 기록 저장</button>
        <div class="card tight">${b.quick_logs.slice().reverse().slice(0, 30).map(q => `<div class="row between" style="padding:4px 0;font-size:13px"><span><b>${esc(q.type)}</b> ${esc(q.memo || '')}</span><span class="tiny muted">${esc(q.date)} ${esc(q.time || '')}</span></div>`).join('') || '<div class="tiny muted">빠른 기록이 없어요</div>'}</div>
      </div>`;
    } else if (tab === 'vacc') {
      const done = new Set(b.vaccines.map(v => v.key));
      body = `<div class="stack">
        <div class="tiny muted">질병관리청 예방접종도우미(<a href="https://nip.kdca.go.kr" target="_blank" rel="noopener noreferrer">nip.kdca.go.kr</a>) · 영유아 건강검진(<a href="https://www.nhis.or.kr" target="_blank" rel="noopener noreferrer">nhis.or.kr</a>)에서 실제 일정·기록을 확인하세요. 아래는 일반 참고 템플릿이에요.</div>
        <div class="card tight">${BABY_VACCINES.map(([when, what], i) => { const key = `v${i}`; const on = done.has(key); return `<label class="row" style="gap:8px;min-height:44px;border-bottom:1px solid var(--line);padding:4px 0"><input type="checkbox" data-bj-vac="${key}" ${on ? 'checked' : ''} style="width:20px;height:20px;flex:none"><span class="grow small"><b>${esc(when)}</b> · ${esc(what)}</span></label>`; }).join('')}</div>
      </div>`;
    } else {
      const gd = guideData || { stages: [], situations: [], official_links: [] };
      const stg = guideStage || autoStageForBaby(b.baby, today);
      const stage = gd.stages.find(s => s.id === stg) || gd.stages[0];
      const checkedIds = new Set(b.guide_check || []);
      if (!stage) body = '<div class="empty">가이드 데이터를 불러오지 못했어요</div>';
      else {
        const genderNote = stage.gender_note || null;
        const tl = Array.isArray(stage.postpartum_timeline) ? stage.postpartum_timeline : [];
        body = `<div class="stack">
          <div class="chip-row chip-scroll" id="bj-stage-row" aria-label="연령 단계">${gd.stages.map(s => `<button type="button" class="chip${stage.id === s.id ? ' active' : ''}" data-bj-stage="${esc(s.id)}" style="min-height:44px">${esc(s.name)}</button>`).join('')}</div>
          <div class="chip-row" id="bj-gender-row">${[['common', '공통'], ['girl', '여아 참고'], ['boy', '남아 참고']].map(([k, l]) => `<button type="button" class="chip${guideGender === k ? ' active' : ''}" data-bj-gender="${k}" style="min-height:44px">${l}</button>`).join('')}</div>
          <div class="card soft tight"><div class="bold small">${esc(stage.name)} <span class="tiny muted">(${esc(stage.age_range)})</span></div><div class="small mt4">${esc(stage.summary)}</div></div>
          ${guideGender !== 'common' && genderNote ? `<div class="card tight small" style="color:var(--warn-text);background:var(--warn-bg)">${esc(genderNote)}</div>` : ''}
          ${tl.length ? `<details class="card tight" id="baby-timeline-details"><summary class="bold small" style="cursor:pointer;min-height:44px;display:flex;align-items:center">🍼 산후조리원 · 출산 전후 타임라인 (아빠 / 엄마 역할)</summary><div class="stack mt4">${tl.map(t => `<div class="card tight" style="padding:8px 10px"><div class="small bold">${esc(t.when)}</div><div class="tiny mt4"><b>아빠</b> · ${esc(t.dad)}</div><div class="tiny mt4"><b>엄마</b> · ${esc(t.mom)}</div>${t.link ? `<a class="tiny" href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">공식 확인 링크 ›</a>` : ''}</div>`).join('')}<div class="tiny muted">산후조리원 기간·비용·지자체 지원금·출생신고 기한은 시설·지자체마다 달라 정부24·복지로·보건소 공식 확인이 우선이에요.</div></div></details>` : ''}
          <div class="small bold mt4">✅ 준비물 체크리스트 <span class="tiny muted">(필수 ${stage.checklists.filter(c => c.essential).length} / 전체 ${stage.checklists.length})</span></div>
          <div class="card tight">${stage.checklists.map(c => `<div class="row" style="gap:8px;align-items:flex-start;border-bottom:1px solid var(--line);padding:6px 0">
            <input type="checkbox" data-bj-gc="${esc(c.id)}" ${checkedIds.has(c.id) ? 'checked' : ''} style="width:20px;height:20px;flex:none;margin-top:2px">
            <span class="grow small"><b>${esc(c.name)}</b> ${c.essential ? '<span class="badge tone-warn">필수</span>' : '<span class="badge tone-muted">선택</span>'}<br><span class="tiny muted">${esc(c.note || '')}</span></span>
            <button type="button" class="btn ghost sq" data-bj-shop="${esc(c.id)}" data-bj-name="${esc(c.name)}" style="flex:none" aria-label="${esc(c.name)} 장보기에 담기" title="장보기에 담기">${iconSvg('plus', 18)}</button>
          </div>`).join('')}</div>
          <div class="small bold mt4">👨‍👩‍👦 연령·성별 맞춤 양육·교육</div>
          ${stage.education.map((e, i) => `<details class="card tight" id="baby-edu-${i}"><summary class="small bold" style="cursor:pointer;min-height:44px;display:flex;align-items:center">${esc(e.topic)}</summary><div class="small mt4" style="line-height:1.7">${esc(e.detail)}</div></details>`).join('')}
          <div class="card danger-soft tight small"><b>⚠ ${esc(gd.disclaimer || '응급 참고용이며 위급 시 119 또는 의료진 상담 우선.')}</b></div>
          <div class="small bold">🚨 상황별 대처 가이드</div>
          ${gd.situations.map((s, i) => `<details class="card tight" id="baby-sit-${i}"><summary class="small bold" style="cursor:pointer;min-height:44px;display:flex;align-items:center">${esc(s.name)}</summary>
            <div class="card soft tight mt4 tiny" style="color:var(--danger-text);background:var(--danger-bg)"><b>위험 신호 — 바로 응급실/119</b>${s.red_flags.map(f => `<div>· ${esc(f)}</div>`).join('')}</div>
            <ol class="small mt4" style="padding-left:18px;line-height:1.7">${s.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
            <div class="tiny muted mt4">${esc(s.note || '')}</div></details>`).join('')}
          <div class="card tight"><div class="small bold">🔗 공식 확인 링크</div>${gd.official_links.map(l => `<div class="tiny mt4">· <a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.name)}</a> — ${esc(l.desc)}</div>`).join('')}</div>
          <div class="tiny muted">${esc(gd.note || '')} · 기준일 ${esc(gd.updated_at || '')}</div>
        </div>`;
      }
    }
    const html = `<div class="stack">
      <details class="card tight basis-details" id="baby-info-details" ${infoOpen ? 'open' : ''}>
        <summary class="basis-summary"><span class="small bold">👶 아기 기본 정보</span><span class="basis-line tiny muted">${esc(info ? info.label : '')}</span><span class="basis-more">설정</span></summary>
        <div class="form-grid mt8">
          <div class="field"><label for="bj-name">태명·이름</label><input class="input" id="bj-name" value="${esc(b.baby.name || '')}" placeholder="예: 태명"></div>
          <div class="field"><label for="bj-due">출생예정일</label>${dateInputHTML('bj-due', b.baby.due_date || '', { label: '출생예정일' })}</div>
          <div class="field"><label for="bj-birth">출생일</label>${dateInputHTML('bj-birth', b.baby.birth_date || '', { label: '출생일' })}</div>
          <div class="field"><label>&nbsp;</label><button type="button" class="btn soft sq" data-bj-info-save>정보 저장</button></div>
        </div>
      </details>
      <div class="seg baby-tabs">${tabBtn('diary', '일기')}${tabBtn('growth', '성장')}${tabBtn('quick', '수유')}${tabBtn('vacc', '접종')}${tabBtn('guide', '가이드')}</div>
      ${body}
    </div>`;
    sheet.querySelector('.sheet-body').innerHTML = html;
  };
  openSheet({
    title: '🍼 육아수첩 · 육아일기', html: '', wide: true, id: 'baby-sheet',
    onMount(sheet) {
      paint(sheet);
      sheet.addEventListener('toggle', (e) => { if (e.target && e.target.id === 'baby-info-details') infoOpen = e.target.open; }, true);
      sheet.addEventListener('change', async (e) => {
        if (e.target.id === 'bj-photo' && e.target.files && e.target.files[0]) {
          const file = e.target.files[0]; e.target.value = '';
          if (!isLikelyImageFile(file)) { toast('사진 파일만 넣을 수 있어요'); return; }
          try { newPhoto = await processImageSquare(file, 640, 0.8); const prev = sheet.querySelector('#bj-photo-prev'); if (prev) prev.innerHTML = `<img src="${newPhoto}" alt="첨부 사진" style="width:100%;max-height:180px;object-fit:cover;border-radius:8px">`; } catch (err) { console.warn('[rakhome] baby photo', err); toast(photoErrorMessage(err)); }
        }
        if (e.target.matches && e.target.matches('[data-bj-vac]')) {
          const st = store(); const b = ensureBaby(st.state); const key = e.target.dataset.bjVac;
          b.vaccines = b.vaccines.filter(v => v.key !== key);
          if (e.target.checked) b.vaccines.push({ key, done_on: todayKST() });
          st.save('baby-vacc');
        }
        if (e.target.matches && e.target.matches('[data-bj-gc]')) {
          const st = store(); const b = ensureBaby(st.state); const id = e.target.dataset.bjGc;
          b.guide_check = Array.isArray(b.guide_check) ? b.guide_check.filter(x => x !== id) : [];
          if (e.target.checked) b.guide_check.push(id);
          st.save('baby-guide-check');
        }
      });
      sheet.addEventListener('click', (e) => {
        const t = e.target;
        const tb = t.closest('[data-bj-tab]'); if (tb) { tab = tb.dataset.bjTab; paint(sheet); return; }
        const sg = t.closest('[data-bj-stage]'); if (sg) { guideStage = sg.dataset.bjStage; paint(sheet); return; }
        const gg = t.closest('[data-bj-gender]'); if (gg) { guideGender = gg.dataset.bjGender; paint(sheet); return; }
        const shop = t.closest('[data-bj-shop]'); if (shop) {
          const st = store(); const b = ensureBaby(st.state); const nm = shop.dataset.bjName || '육아 준비물';
          if (!st.state.shopping.some(x => !x.checked && x.name === nm)) {
            st.state.shopping.push({ id: uid('sh'), name: nm, qty: null, source_consumable_id: null, store_hint: '육아 준비물', checked: false, auto: true, added_at: todayKST() });
            st.save('baby-shop'); toast(`장보기에 [${nm}] 담았어요`);
          } else toast('이미 장보기에 있어요');
          return;
        }
        if (t.closest('[data-bj-info-save]')) {
          const st = store(); const b = ensureBaby(st.state);
          b.baby.name = textOrNull(sheet.querySelector('#bj-name').value);
          b.baby.due_date = textOrNull(sheet.querySelector('#bj-due').value);
          b.baby.birth_date = textOrNull(sheet.querySelector('#bj-birth').value);
          st.save('baby-info'); toast('아기 기본 정보 저장'); paint(sheet); return;
        }
        if (t.closest('[data-bj-diary-new]')) {
          newPhoto = null;
          const html = `<div class="stack">
            <div class="form-grid">
              <div class="field"><label for="bd-date">날짜</label>${dateInputHTML('bd-date', todayKST(), { label: '날짜' })}</div>
              <div class="field"><label for="bd-title">제목</label><input class="input" id="bd-title" placeholder="예: 첫 뒤집기 성공!"></div>
            </div>
            <div class="chip-row" id="bd-tags">${BABY_TAGS.map(x => `<button type="button" class="chip" data-bd-tag="${x}" style="min-height:44px">${x}</button>`).join('')}</div>
            <div class="field"><label for="bd-content">내용</label><textarea class="input" id="bd-content" rows="4" placeholder="오늘의 육아 이야기"></textarea></div>
            <div class="field"><label for="bj-photo">사진 첨부 (선택 · 자동 압축)</label><input class="input" id="bj-photo" type="file" accept="image/*"><div id="bj-photo-prev" class="mt4"></div></div>
            <button type="button" class="btn primary sq" data-bd-save>육아일기 저장</button>
          </div>`;
          const sub = openSheet({ title: '육아일기 추가', html, wide: true, id: 'baby-diary-sheet', onMount(s2) {
            const tags = new Set();
            s2.addEventListener('click', async (ev) => {
              const tg = ev.target.closest('[data-bd-tag]'); if (tg) { const v = tg.dataset.bdTag; if (tags.has(v)) { tags.delete(v); tg.classList.remove('active'); } else { tags.add(v); tg.classList.add('active'); } return; }
              if (ev.target.closest('[data-bd-save]')) {
                const st = store(); const b = ensureBaby(st.state);
                const title = (s2.querySelector('#bd-title').value || '').trim() || '육아일기';
                b.diaries.push({ id: uid('bdy'), date: s2.querySelector('#bd-date').value || todayKST(), title, tags: Array.from(tags), content: textOrNull(s2.querySelector('#bd-content').value), photo: newPhoto, created_at: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16) });
                st.save('baby-diary'); toast('육아일기 저장 완료'); tab = 'diary'; openBabyJournalSheet(); return;
              }
            });
          } });
          return;
        }
        const del = t.closest('[data-bj-del-diary]'); if (del) { const st = store(); const b = ensureBaby(st.state); b.diaries = b.diaries.filter(x => x.id !== del.dataset.bjDelDiary); st.save('baby-diary-del'); paint(sheet); return; }
        if (t.closest('[data-bj-growth-save]')) {
          const st = store(); const b = ensureBaby(st.state);
          const height = numOrNull(sheet.querySelector('#bg-h').value), weight = numOrNull(sheet.querySelector('#bg-w').value), head = numOrNull(sheet.querySelector('#bg-head').value);
          if (height == null && weight == null && head == null) { toast('키·몸무게·머리둘레 중 하나를 입력해 주세요'); return; }
          b.growth.push({ id: uid('bgr'), date: sheet.querySelector('#bg-date').value || todayKST(), height, weight, head });
          b.growth.sort((x, y) => (x.date || '').localeCompare(y.date || ''));
          st.save('baby-growth'); toast('성장 기록 저장'); paint(sheet); return;
        }
        if (t.closest('[data-bj-quick-save]')) {
          const st = store(); const b = ensureBaby(st.state);
          b.quick_logs.push({ id: uid('bq'), date: todayKST(), time: sheet.querySelector('#bq-time').value || null, type: sheet.querySelector('#bq-type').value, memo: textOrNull(sheet.querySelector('#bq-memo').value) });
          st.save('baby-quick'); toast('빠른 기록 저장'); paint(sheet); return;
        }
      });
    },
  });
}
