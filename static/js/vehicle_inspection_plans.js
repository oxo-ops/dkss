(() => {
    'use strict';
    const panel = document.querySelector('#inspection-plan-panel');
    if (!panel || panel.dataset.initialized) return;
    panel.dataset.initialized = 'true';
    const review = document.querySelector('#inspection-plan-review');
    const planner = document.querySelector('[data-inspection-planner]');
    const form = panel.querySelector('#inspection-plan-form');
    const executionForm = panel.querySelector('#inspection-execution-form');
    let executionInitial = '', editorSequence = 0;
    const states = {unreserved:'未予約', reserved:'予約済み', awaiting:'実施確認待ち', completed:'実施済み', candidate:'予定未登録'};
    const labels = { '3month': '3か月点検', '12month': '12か月点検', vehicle_inspection: '車検', annual_unconfirmed: '車検／12か月点検・区分未確認', ad_hoc: '突発修理' };
    const sourceLabels = { expiry: '車検証満了日からの候補', manual: '手動で登録した予定', document: '点検簿の次回記載から反映', calculated: '周期から自動算出した候補', maintenance: '整備・修理に登録された実績' };
    let batchTargets = null;
    let current = null, vehicle = null, initial = '', pending = null, data = null, selected = new Set();
    const args = planner ? JSON.parse(planner.dataset.planArgs || '{}') : {};
    const filters = planner?.querySelector('[data-plan-filters]');
    const filterPanel = planner?.querySelector('[data-plan-filter-panel]');

    const node = (tag, text, cls) => {
        const el = document.createElement(tag);
        if (text !== undefined) el.textContent = text;
        if (cls) el.className = cls;
        return el;
    };
    let filterDialog=null,viewDialog=null;
    const viewSwitch=planner?.querySelector('.ip-view-switch');
    function syncFilterPresentation(){
        if(!filterPanel)return;
        const mobile=window.matchMedia('(max-width:700px)').matches;
        if(mobile){
            if(!filterDialog){
                filterDialog=node('dialog',undefined,'ip-filter-dialog');filterDialog.id='inspection-plan-filter-dialog';filterDialog.setAttribute('aria-labelledby','ip-filter-dialog-title');
                const header=node('div',undefined,'ip-filter-dialog-heading'),title=node('h2','絞り込み');title.id='ip-filter-dialog-title';
                const close=node('button','×');close.type='button';close.setAttribute('aria-label','絞り込みを閉じる');close.addEventListener('click',()=>filterDialog.close());header.append(title,close);filterDialog.append(header);
                filterDialog.addEventListener('close',()=>planner.querySelector('[data-plan-filter-toggle]').setAttribute('aria-expanded','false'));planner.append(filterDialog);
            }
            filterPanel.open=true;filterDialog.append(filterPanel);
            if(!viewDialog){
                viewDialog=node('div',undefined,'ip-view-popover');viewDialog.id='inspection-plan-view-options';viewDialog.setAttribute('popover','auto');viewDialog.setAttribute('aria-label','表示形式');
                viewDialog.addEventListener('toggle',event=>planner.querySelector('[data-plan-view-toggle]').setAttribute('aria-expanded',String(event.newState==='open')));planner.append(viewDialog);
                const toggle=planner.querySelector('[data-plan-view-toggle]');toggle.setAttribute('aria-controls',viewDialog.id);toggle.setAttribute('aria-haspopup','true');
                viewDialog.addEventListener('keydown',event=>{
                    if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
                    event.preventDefault();const buttons=[...viewSwitch.querySelectorAll('[data-view]')],i=buttons.indexOf(document.activeElement);
                    const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(i+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[next].focus();
                });
            }
            viewDialog.append(viewSwitch);
        }else{
            if(filterDialog?.open)filterDialog.close();if(viewDialog?.matches(':popover-open'))viewDialog.hidePopover();
            planner.querySelector('.card-title-row').after(viewSwitch);
            planner.querySelector('[data-plan-active-filter]').after(filterPanel);filterPanel.open=true;
        }
    }
    function openFilterPanel(search=false){
        syncFilterPresentation();
        if(window.matchMedia('(max-width:700px)').matches){filterDialog.showModal();planner.querySelector('[data-plan-filter-toggle]').setAttribute('aria-expanded','true');}
        if(search)filters.elements.search.focus();
    }
    if(filterPanel){syncFilterPresentation();window.matchMedia('(max-width:700px)').addEventListener('change',syncFilterPresentation);}
    function error(root, selector, message = '') {
        const el = root.querySelector(selector);
        el.textContent = message; el.hidden = !message;
    }
    async function api(path = '', body) {
        const response = await fetch('/api/vehicle/inspection-plans' + path, {
            method: body ? 'POST' : 'GET', credentials: 'same-origin',
            headers: body ? { 'Content-Type': 'application/json', 'X-CSRFToken': document.querySelector('meta[name="csrf-token"]')?.content || '' } : {},
            body: body ? JSON.stringify({...body, kind_contract: 'independent-v1'}) : undefined
        });
        const text = await response.text();
        let value; try { value = JSON.parse(text); } catch (_) { value = null; }
        if (!response.ok || !value) {
            const parsed = new DOMParser().parseFromString(text, 'text/html');
            throw new Error(value?.message || parsed.querySelector('p')?.textContent || '保存できませんでした。内容を保持しています。最新の予定を確認してください。');
        }
        return value;
    }
    function annualURL(scope = 'office') {
        const url = new URL('/vehicle/inspection-plans', location.origin);
        url.searchParams.set('scope', scope);
        if (vehicle?.id) url.searchParams.set('vehicle_id', vehicle.id);
        if (current?.kind) url.searchParams.set('kind', current.kind);
        if (vOffice()) url.searchParams.set('office', vOffice());
        return url;
    }
    function vOffice() { return vehicle?.office && vehicle.office !== '営業所未設定' ? vehicle.office : ''; }
    function dirty() { return (initial && new URLSearchParams(new FormData(form)).toString() !== initial) || (!executionForm.hidden && executionInitial !== new URLSearchParams(new FormData(executionForm)).toString()); }
    function closePanel() {
        if (dirty() && !window.confirm('変更を保存せずに閉じますか？')) return;
        panel.close();
    }
    function openEditor(row, v, editable = true, targetRows = null) {
        editable = editable && row.kind !== 'annual_unconfirmed';
        current = { ...row }; vehicle = v; batchTargets = targetRows;
        panel.querySelector('.ip-scope').hidden = !!targetRows;
        panel.querySelector('.ip-actual').hidden = !!targetRows;
        panel.querySelector('[data-plan-kind-label]').textContent = labels[row.kind];
        panel.querySelector('[data-plan-vehicle-label]').textContent = targetRows ? targetRows.length + '台を一括登録' : v.number;
        panel.querySelector('[data-plan-office-label]').textContent = v.office || '営業所未設定';
        panel.querySelector('[data-plan-month-label]').textContent = row.source === 'maintenance' ? '実施月' : '次回予定月';
        ['planned_month', 'reservation_date', 'factory', 'note'].forEach(key => {
            form.elements[key].value = row[key] || ''; form.elements[key].disabled = !editable;
        });
        panel.querySelector('[data-plan-source]').textContent = row.kind==='vehicle_inspection'&&row.status==='candidate'&&row.expiry_date ? '車検証満了日：'+row.expiry_date+' ／ 予定未登録（予約はまだ登録されていません）' : (sourceLabels[row.source] || '') + (row.document_date ? ' ／ 原本記載日 ' + row.document_date : '');
        if (row.duplicate_note) panel.querySelector('[data-plan-source]').textContent += ' ／ ' + row.duplicate_note;
        panel.querySelector('[data-plan-save]').hidden = !editable || row.status === 'completed';
        panel.querySelector('[data-plan-cancel-record]').hidden = !editable || !row.id || ['cancelled','completed'].includes(row.status);
        const link = panel.querySelector('[data-plan-annual]');
        link.href = annualURL(v.office ? 'office' : 'company');
        panel.querySelector('[data-plan-scope="office"]').disabled = !v.office;
        initial = new URLSearchParams(new FormData(form)).toString();
        error(panel, '[data-plan-error]');
        executionForm.reset(); executionForm.hidden = true; form.hidden = false;
        const toggle = panel.querySelector('[data-execution-toggle]');
        toggle.hidden = !!targetRows || !editable || row.status === 'cancelled';
        executionForm.querySelector('[data-certificate-evidence]').hidden = !['12month', 'vehicle_inspection'].includes(row.kind);
        executionForm.elements.new_expiry.closest('label').hidden = row.kind !== 'vehicle_inspection';
        executionForm.querySelector('[data-periodic-next] small').textContent = row.kind === 'vehicle_inspection' ? '車検の次回予定は確認した月を入力してください。空欄では周期を推測しません。' : '空欄なら実施月から周期に応じた予定月を算出します。予約日は設定しません。';
        executionForm.querySelector('[data-periodic-next]').hidden = row.kind === 'ad_hoc';
        executionForm.elements.confirmation.required = false;
        executionForm.elements.confirmed.required = false;
        executionForm.elements.performed_date.value = row.performed_date || '';
        executionForm.elements.new_expiry.value = row.kind === 'vehicle_inspection' ? (row.new_expiry || '') : '';
        executionForm.elements.confirmation.value = row.evidence_note || '';
        const docs = executionForm.elements.document_id; docs.replaceChildren();
        const pendingDoc = node('option', '未受領・後日追加'); pendingDoc.value = ''; docs.append(pendingDoc);
        const targets = executionForm.elements.target_plan;
        targets.replaceChildren(); const empty = node('option', '過去の実施（対象予定なし）'); empty.value = ''; targets.append(empty);
        if (row.id && row.status === 'planned') {
            const option = node('option', row.planned_month + ' の予定を実施済みにする'); option.value = row.id; targets.append(option);
            const currentMonth = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit' }).format(new Date());
            if (row.planned_month <= currentMonth) targets.value = String(row.id);
        }
        executionForm.elements.factory.value = row.factory || '';
        const sequence = ++editorSequence;
        panel.querySelector('[data-plan-current-status]').textContent = row.status === 'completed' ? '実施済み ' + (row.performed_date || '') + ' ／ 書類' + (row.document_status || '未確認') : states[row.display_state] || (row.reservation_date ? '予約済み' : row.id ? '未予約' : '予定未登録');
        panel.querySelector('[data-plan-last]').textContent = '実施記録を確認中…';
        panel.querySelector('[data-plan-record-link]').hidden = true;
        panel.querySelector('[data-plan-maintenance-link]').hidden = true;
        panel.querySelector('[data-plan-evidence]').textContent = row.evidence_note ? '確認根拠：' + row.evidence_note + (row.new_expiry ? ' ／ 更新後満了日 ' + row.new_expiry : '') : '';
        api('?detail=1&vehicle_id=' + encodeURIComponent(v.id)).then(value => {
            if (sequence !== editorSequence) return;
            (value.documents || []).forEach(d => { const o = node('option', d.name); o.value = d.id; docs.append(o); });
            const actual = row.record_url ? row : value.latest[row.kind];
            panel.querySelector('[data-plan-last]').textContent = actual ? (row.record_url ? '実施記録：' : '直近の実施：') + actual.performed_date + ' ／ 書類' + actual.document_status + (actual.factory ? ' ／ ' + actual.factory : '') : '実施記録なし（実施したかは未確認）';
            const link = panel.querySelector('[data-plan-record-link]'); link.hidden = !actual?.record_url;
            const caseLink = panel.querySelector('[data-plan-maintenance-link]');
            caseLink.hidden = !actual?.maintenance_url;
            if (actual?.maintenance_url) caseLink.href = actual.maintenance_url;
            if (actual?.record_url) {
                link.href = actual.record_url;
                link.textContent = actual.record_link_label || '点検記録の原本を開く ↗';
            }
        }).catch(e => { if (sequence === editorSequence) panel.querySelector('[data-plan-last]').textContent = e.message; });
        panel.showModal();
    }
    document.querySelectorAll('[data-inspection-plan-open]').forEach(button => button.addEventListener('click', async () => {
        button.disabled = true;
        try {
            const value = await api('?detail=1&vehicle_id=' + encodeURIComponent(button.dataset.vehicleId));
            const kind = button.dataset.inspectionPlanOpen;
            openEditor(value.plans[kind] || { id: null, version: 0, vehicle_record_id: value.vehicle.id, kind, planned_month: '', source: 'manual' }, value.vehicle, value.can_edit);
        } catch (e) { window.alert(e.message); }
        finally { button.disabled = false; }
    }));
    panel.querySelectorAll('[data-plan-close]').forEach(b => b.addEventListener('click', closePanel));
    panel.addEventListener('cancel', e => { e.preventDefault(); closePanel(); });
    panel.querySelectorAll('[data-plan-scope]').forEach(b => b.addEventListener('click', () => {
        if (b.dataset.planScope === 'vehicle') return;
        if (dirty() && !window.confirm('未保存の変更があります。保存せずに年間計画へ移りますか？')) return;
        location.href = annualURL(b.dataset.planScope);
    }));
    async function saveChangesHere(changes) {
        const value = await api('/preview', { changes });
        await api('/save', { changes, token: value.token });
    }
    async function finishPlanSave() {
        initial = ''; panel.close();
        if (planner) {
            try { await load(); }
            catch (_) { error(planner, '[data-planner-error]', '保存しました。最新の表示を取得できません。再登録せず画面を更新してください。'); }
        } else location.reload();
    }
    async function showReview(changes) {
        const value = await api('/preview', { changes });
        pending = { changes, token: value.token };
        review.dataset.savePath = '/save';
        review.querySelector('#inspection-plan-review-title').textContent = '予定の変更を確認';
        review.querySelector('[data-plan-review-count]').textContent = value.changes.length + '件の変更。確定済みの予約変更もここで確認してください。';
        const tbody = review.querySelector('[data-plan-review-rows]'); tbody.replaceChildren();
        const description = p => p ? (p.status === 'cancelled' ? '取消' : p.planned_month) + '\n予約日 ' + (p.reservation_date || '未定') + '\n' + (p.factory || '実施先未定') + (p.note ? '\n' + p.note : '') : '未登録';
        value.changes.forEach(change => {
            const tr = node('tr');
            [change.number + '\n' + labels[change.after.kind], description(change.before), description(change.after)].forEach(text => tr.append(node('td', text)));
            tbody.append(tr);
        });
        error(review, '[data-review-error]'); review.showModal();
    }
    form.addEventListener('submit', async e => {
        e.preventDefault();
        if (!form.reportValidity()) return;
        const button = form.querySelector('[data-plan-save]'); if(button.disabled)return; button.disabled = true;
        try {
            const values = Object.fromEntries(new FormData(form));
            const changes = (batchTargets || [current]).map(target => ({ ...target, ...values,
                status: 'planned', period_key: target.id ? target.period_key : values.planned_month }));
            await saveChangesHere(changes);
            await finishPlanSave();
        } catch (e) { error(panel, '[data-plan-error]', e.message); }
        finally { button.disabled = false; }
    });
    panel.querySelector('[data-plan-cancel-record]').addEventListener('click', async () => {
        try { await showReview([{ ...current, status: 'cancelled' }]); }
        catch (e) { error(panel, '[data-plan-error]', e.message); }
    });
    review.querySelectorAll('[data-review-close]').forEach(b => b.addEventListener('click', () => review.close()));
    review.querySelector('[data-review-save]').addEventListener('click', async e => {
        const button = e.currentTarget; button.disabled = true;
        try {
            await api(review.dataset.savePath || '/save', pending);
            review.close(); panel.close(); initial = '';
            if (planner) { await load(); } else location.reload();
        } catch (e) { error(review, '[data-review-error]', e.message); }
        finally { button.disabled = false; }
    });
    panel.querySelector('[data-execution-toggle]').addEventListener('click', () => {
        executionForm.hidden = false; form.hidden = true;
        panel.querySelector('[data-execution-toggle]').hidden = true;
        executionInitial = new URLSearchParams(new FormData(executionForm)).toString();
        error(panel, '[data-execution-error]'); executionForm.elements.performed_date.focus();
    });
    panel.querySelector('[data-execution-back]').addEventListener('click', () => {
        if (executionInitial !== new URLSearchParams(new FormData(executionForm)).toString() && !window.confirm('実施登録の入力を保存せずに戻りますか？')) return;
        executionForm.hidden = true; form.hidden = false; panel.querySelector('[data-execution-toggle]').hidden = false;
    });
    executionForm.addEventListener('submit', async e => {
        e.preventDefault();
        if (!executionForm.reportValidity()) return;
        const button = executionForm.querySelector('[type=submit]'); button.disabled = true;
        try {
            const values = Object.fromEntries(new FormData(executionForm));
            const payload = { ...values, confirmed: executionForm.elements.confirmed.checked, vehicle_record_id: vehicle.id, kind: current.kind,
                plan_id: values.target_plan || null, version: values.target_plan ? current.version : 0 };
            const response = await api('/execution/preview', payload), result = response.result, actual = result.execution;
            pending = { ...payload, token: response.token }; review.dataset.savePath = '/execution/save';
            review.querySelector('#inspection-plan-review-title').textContent = '点検の実施登録を確認';
            review.querySelector('[data-plan-review-count]').textContent = (values.document_id ? '根拠書類を関連付けて登録します。' : '実施済み・書類未受領として登録します。') + (result.warning || '');
            const tbody = review.querySelector('[data-plan-review-rows]'); tbody.replaceChildren();
            const tr = node('tr');
            [result.number + '\n' + labels[actual.kind], result.before ? result.before.planned_month + ' の予定（実施未確認）' : '実施記録なし',
                '実施済み ' + actual.performed_date + '\n' + (actual.factory || '実施先未登録') + (result.certificate_evidence ? (actual.kind === 'vehicle_inspection' ? '\n更新後満了日 ' + (result.certificate_evidence?.new_expiry || '未確認') : '') + '\n確認根拠 ' + result.certificate_evidence.confirmation : actual.kind === 'ad_hoc' ? '\n次回予定の自動作成なし' : '\n次回予定月 ' + actual.next_month) + (actual.next_source === 'calculated' ? '（周期から算出）' : '') + (result.skip_next_for_newer_record ? '\n新しい実績があるため次回予定は更新しません。' : '') + (result.existing_next.length ? '\n既存の予定・予約は保持します。' : '')].forEach(text => tr.append(node('td', text)));
            tbody.append(tr); error(review, '[data-review-error]'); review.showModal();
        } catch (e) { error(panel, '[data-execution-error]', e.message); }
        finally { button.disabled = false; }
    });
    if (!planner) return;
    if (planner.querySelector('[data-alert-check-status]')) {
        api('/alerts/status').then(value => {
            planner.querySelector('[data-alert-check-status]').textContent = value.last_checked_at ? '／確認済み' : '／未確認';
            const missing = value.report.no_recipient || 0, invalid = value.report.invalid || 0;
            const warning = planner.querySelector('[data-alert-recipient-warning]');
            warning.textContent = (missing ? '通知先がない予定 ' + missing + '件。車両と管理者の所属営業所を確認してください。' : '') + (invalid ? ' 予定月・予約日の要確認 ' + invalid + '件。' : '');
            warning.hidden = !warning.textContent;
        }).catch(() => { planner.querySelector('[data-alert-check-status]').textContent = '／確認できませんでした'; });
    }
    let view = ['year','calendar'].includes(args.view) ? args.view : 'month', kind = args.kind || '', state = args.state || '';
    if(window.matchMedia('(max-width:700px)').matches&&!new URLSearchParams(location.search).has('view'))view='calendar';
    const periodControl=planner.querySelector('[data-plan-period]'),periodHome=planner.querySelector('[data-period-home]');
    const monthInput=filters.elements.month;
    monthInput.addEventListener('click',()=>{try{monthInput.showPicker?.();}catch(_){}});
    let focus = args.vehicle_id ? Number(args.vehicle_id) : null;
    let loadNumber = 0, initialized = false;
    filters.elements.search.value=new URLSearchParams(location.search).get('q')||'';
    const localMonth = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit'}).format(new Date());
    filters.elements.month.value = args.month || (args.year ? args.year + '-04' : localMonth());
    const norm = s => (s || '').normalize('NFKC').replace(/\s/g, '').toLowerCase();
    // Search only records already returned by the company/office-scoped API.
    // A content match includes that record, not every record of its vehicle.
    function matchesSearch(v, row = null) {
        const query = norm(filters.elements.search.value);
        if (!query) return true;
        const fields = [v?.number, v?.chassis_number];
        if (row) fields.push(labels[row.kind], row.factory, row.note, row.invoice_summary, row.summary);
        return fields.some(value => norm(value).includes(query));
    }
    const fiscalYear = m => Number(m.slice(0,4)) - (Number(m.slice(5)) < 4 ? 1 : 0);
    function monthYear() { return fiscalYear(filters.elements.month.value); }
    let committedMonth=monthInput.value, yearCursor='', yearTarget='', navigationLoad=0, yearNavigationPending=0, activeLoad=0;
    function validMonth(m) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(m)&&m>='2000-01'&&m<='2098-12'; }
    function shiftedMonth(m,delta) { const [y,n]=m.split('-').map(Number),v=y*12+n-1+delta;return Math.floor(v/12)+'-'+String(v%12+1).padStart(2,'0'); }
    function showYearMonth(mon) {
        yearCursor=mon;
        planner.querySelector('[data-year-month-picker]').value=mon;
        planner.querySelector('[data-period-title]').textContent=fiscalYear(mon)+'年度';
        planner.querySelector('[data-year-position]').textContent=Number(mon.slice(0,4))+'年'+Number(mon.slice(5))+'月を表示';
    }
    async function navigateMonth(mon) {
        if(!validMonth(mon))return;
        if(view==='year'&&data&&fiscalYear(mon)===monthYear()) {
            if(navigationLoad===loadNumber){++loadNumber;yearNavigationPending=0;}yearTarget=mon;showYearMonth(mon);draw();return;
        }
        const seq=loadNumber+1;navigationLoad=seq;yearNavigationPending=seq;
        try { await load(mon); } catch(e) { if(seq===loadNumber)error(planner,'[data-planner-error]','表示期間を変更できませんでした。元の表示を保持しています。'); }
        finally { if(yearNavigationPending===seq)yearNavigationPending=0; }
    }
    function periodRows() {
        if (!data) return [];
        const vehicles = data.vehicles.filter(v => !focus || v.id === focus);
        const ids = new Set(vehicles.map(v=>v.id));
        return data.plans.filter(p => ids.has(p.vehicle_record_id) && p.status !== 'cancelled' && (!kind || p.kind === kind) && matchesSearch(vehicles.find(v=>v.id===p.vehicle_record_id), p) &&
            (view === 'year' || p.planned_month === filters.elements.month.value || p.performed_date?.slice(0,7) === filters.elements.month.value || p.expiry_date?.slice(0,7) === filters.elements.month.value));
    }
    function visiblePlans() { return periodRows().filter(p => !state || p.display_state === state); }
    let searchDialog = null, searchInitial = '', searchHome = null;
    function closeSearch() {
        if (searchDialog?.open) { restoreSearch(); searchDialog.close(); }
    }
    function handleSearchKey(event) {
        if (!searchDialog?.open || event.isComposing) return;
        if (event.key === 'Escape') {
            // type=search otherwise consumes Escape to clear only the query.
            event.preventDefault(); closeSearch();
        } else if (event.key === 'Enter') {
            event.preventDefault(); renderSearchResults(); filters.elements.search.blur();
        }
    }
    function renderSearchResults() {
        if (!searchDialog?.open) return;
        const list = searchDialog.querySelector('[data-search-results]');
        const summary = searchDialog.querySelector('[data-search-status]');
        const input = filters.elements.search;
        searchDialog.querySelector('[data-search-clear]').hidden = !input.value;
        list.replaceChildren();
        if (!norm(input.value)) { summary.textContent = ''; return; }
        if (!data) { summary.textContent = '読み込み中'; return; }
        const rows = visiblePlans();
        const mon = view === 'year' ? null : filters.elements.month.value;
        const invoices = (data.invoice_actuals || []).filter(f => !kind && (!state || state === 'completed') &&
            (view === 'year' || !f.performed_date || f.performed_date.slice(0,7) === mon) &&
            data.vehicles.some(v => v.id === f.vehicle_record_id && (!focus || v.id === focus) && matchesSearch(v, f)));
        summary.textContent = rows.length + invoices.length ? (rows.length + invoices.length) + '件' : '一致する予定・実績はありません';
        for (const row of rows) {
            const v = data.vehicles.find(v => v.id === row.vehicle_record_id);
            const item = node('li'), button = node('button', undefined, 'ip-search-result');
            button.type = 'button';
            button.append(node('strong', v.number + ' · ' + labels[row.kind]),
                node('span', [row.performed_date || row.reservation_date || row.planned_month, states[row.display_state], row.factory].filter(Boolean).join(' · ')));
            if (row.note || row.invoice_summary) button.append(node('span', row.note || row.invoice_summary, 'ip-search-result-note'));
            button.addEventListener('click', () => { closeSearch(); edit(row, v); });
            item.append(button); list.append(item);
        }
        for (const fact of invoices) {
            const v = data.vehicles.find(v => v.id === fact.vehicle_record_id);
            const item = node('li'), link = invoiceLink(fact);
            link.classList.add('ip-search-result');
            link.prepend(node('strong', v.number));
            // Close the search surface before the existing original chooser runs.
            link.addEventListener('click', closeSearch, {capture: true});
            item.append(link); list.append(item);
        }
    }
    function restoreSearch() {
        if (!searchHome) return;
        const input = filters.elements.search;
        input.value = searchInitial; searchHome.append(input);
        input.removeAttribute('form'); searchHome.hidden = false; searchHome = null;
        planner.querySelector('[data-plan-search-toggle]').setAttribute('aria-expanded','false');
        draw(); planner.querySelector('[data-plan-search-toggle]').focus();
    }
    function openSearch() {
        if (searchDialog?.open) return;
        if (!searchDialog) {
            searchDialog = node('dialog', undefined, 'ip-search-dialog');
            searchDialog.setAttribute('aria-label', '点検計画を検索');
            const bar = node('div', undefined, 'ip-search-bar'), field = node('div', undefined, 'ip-search-field');
            const icon = planner.querySelector('[data-plan-search-toggle] svg').cloneNode(true);
            const clear = node('button', '×', 'ip-search-clear'); clear.type = 'button'; clear.dataset.searchClear = '';
            clear.setAttribute('aria-label', '検索文字を消去');
            clear.addEventListener('click', () => { filters.elements.search.value = ''; draw(); renderSearchResults(); filters.elements.search.focus(); });
            const close = node('button', '×', 'ip-search-close'); close.type = 'button'; close.setAttribute('aria-label', '検索を閉じる'); close.addEventListener('click', closeSearch);
            field.append(icon, clear); bar.append(field, close);
            const status = node('p', '', 'ip-search-status'); status.dataset.searchStatus = ''; status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
            const list = node('ul', undefined, 'ip-search-results'); list.dataset.searchResults = ''; list.setAttribute('aria-label','検索結果');
            searchDialog.append(bar, status, list); planner.append(searchDialog);
            searchDialog.addEventListener('close', restoreSearch);
        }
        if (filterDialog?.open) filterDialog.close();
        searchInitial = filters.elements.search.value;
        const input = filters.elements.search; searchHome = input.parentElement;
        input.setAttribute('form', filters.id); searchHome.hidden = true;
        searchDialog.querySelector('.ip-search-field').insertBefore(input, searchDialog.querySelector('[data-search-clear]'));
        searchDialog.showModal(); planner.querySelector('[data-plan-search-toggle]').setAttribute('aria-expanded','true');
        renderSearchResults(); input.focus();
    }
    function selectionChanged() {
        planner.querySelector('[data-plan-selected]').textContent = selected.size + '台選択';
        planner.querySelector('[data-plan-bulk]').hidden = !data.can_edit || !selected.size;
    }
    function edit(p,v) { openEditor(p,v,data.can_edit && (['planned','candidate','cancelled'].includes(p.status) || (['12month','vehicle_inspection'].includes(p.kind) && p.status === 'completed' && p.document_status === '未受領'))); }
    function invoiceFacts(v, mon) {
        if (kind || (state && state !== 'completed')) return [];
        return (data.invoice_actuals || []).filter(f => f.vehicle_record_id === v.id && matchesSearch(v, f) &&
            (mon ? f.performed_date?.slice(0, 7) === mon : !f.performed_date));
    }
    function showInvoiceDetail(fact) {
        const dialog=document.querySelector('#inspection-plan-source-detail');
        const body=dialog.querySelector('[data-source-detail-body]');body.replaceChildren();
        const vehicle=data.vehicles.find(v=>v.id===fact.vehicle_record_id);
        if(vehicle) body.append(node('p',vehicle.number,'ip-source-vehicle'));
        body.append(node('p',fact.summary,'ip-source-summary'));
        const sources=fact.sources?.length?fact.sources:(fact.source_url?[{url:fact.source_url}]:[]);
        const links=node('div',undefined,'ip-source-links');
        for(const source of sources) {
            if(!source.url)continue;
            const link=node('a',sources.length>1?'元データを確認 · '+(source.filename||'資料'):'元データを確認','btn btn-outline');
            link.href=source.url;link.target='_blank';link.rel='noopener';links.append(link);
        }
        body.append(links.childElementCount?links:node('p','元データなし','muted'));
        if(!dialog.open)dialog.showModal();
    }
    document.querySelector('[data-source-detail-close]')?.addEventListener('click',()=>document.querySelector('#inspection-plan-source-detail').close());
    function invoiceLink(fact) {
        const a=node('button',undefined,'ip-invoice-summary ip-chip');a.type='button';
        a.dataset.status='completed';
        const match=fact.summary.match(/\d{4}\/\d{2}\/\d{2}/);
        const day=match?match[0].slice(5):'日付不明';
        const content=fact.summary.replace(/^\d{4}\/\d{2}\/\d{2}\s*|^実施日不明\s*/,'').replace(/\s+実施$/,'');
        a.append(node('span','✓ '+day,'ip-invoice-date'),node('span',content,'ip-invoice-content'));
        a.setAttribute('aria-label',fact.summary+' ／ 詳細を見る');
        a.title=fact.summary+' ／ 詳細を見る';
        a.addEventListener('click',()=>showInvoiceDetail(fact));
        return a;
    }
    function vehicleCell(v) {
        const td = node('td'), link = node('a',v.number); link.href = '/vehicle/karte/' + v.id + '/inspections'; link.className='ip-vehicle-link';
        td.append(link,node('small',v.office)); if(view==='year')invoiceFacts(v).forEach(f=>td.append(invoiceLink(f))); return td;
    }
    function checkbox(v) {
        const td=node('td'),cb=node('input');cb.type='checkbox';cb.checked=selected.has(v.id);cb.disabled=!data.can_edit;cb.setAttribute('aria-label',v.number+'を選択');
        cb.addEventListener('change',()=>{cb.checked?selected.add(v.id):selected.delete(v.id);draw();});td.append(cb);return td;
    }
    function badge(p) { const b=node('span',states[p.display_state] || '確認が必要','ip-badge');b.dataset.state=p.display_state;return b; }
    const eventLabels = {booking:'入庫予約', expiry:'期限', previous_expiry:'当時の満了日', actual:'実施済み'};
    function calendarEntries(rows,mon) {
        const result=[];
        for(const p of rows) {
            for(const [type,day] of [['booking',p.reservation_date],['expiry',p.expiry_date],['actual',p.performed_date]]) {
                if(day?.slice(0,7)!==mon)continue;
                // A completed booking stays as history; it is not a future slot to fill.
                if(type==='booking'&&p.status==='completed'&&day===p.performed_date)continue;
                result.push({p,day,type:type==='expiry'&&p.status==='completed'?'previous_expiry':type});
            }
        }
        for(const v of data.vehicles.filter(v=>!focus||v.id===focus)) {
            for(const fact of invoiceFacts(v,mon)) {
                result.push({day:fact.performed_date,type:'actual',p:{vehicle_record_id:v.id},invoice:fact});
            }
        }
        return result.sort((a,b)=>a.day.localeCompare(b.day)||a.p.vehicle_record_id-b.p.vehicle_record_id||a.type.localeCompare(b.type));
    }
    const shortKinds={'3month':'3か月','12month':'12か月',vehicle_inspection:'車検',annual_unconfirmed:'区分未確認',ad_hoc:'突発修理'};
    const stateMarks={unreserved:'○',reserved:'●',awaiting:'!',completed:'✓',candidate:'＋'};
    function deadlineState(p) {
        if(!p.expiry_date||p.status==='completed')return '';
        return p.expiry_date<data.today?'overdue':p.expiry_date===data.today?'today':'';
    }
    const deadlineLabels={overdue:'期限超過',today:'本日期限'};
    const shortDate=day=>day?Number(day.slice(5,7))+'/'+Number(day.slice(8,10)):'';
    const calendarDays=new WeakMap();
    function openEntries(title,entries) {
        const dialog=document.querySelector('#inspection-plan-events');
        dialog.querySelector('#ip-events-title').textContent=title;
        const list=dialog.querySelector('[data-events-list]');list.replaceChildren();
        entries.forEach(entry=>list.append(calendarEvent(entry)));dialog.showModal();
    }
    document.querySelector('[data-events-close]')?.addEventListener('click',()=>document.querySelector('#inspection-plan-events').close());
    function calendarEvent(entry,compact=false) {
        const v=data.vehicles.find(v=>v.id===entry.p.vehicle_record_id);
        const small=compact&&window.matchMedia('(max-width:700px)').matches;
        const shortNumber=String(v.number).trim().match(/(?:^|\s)([0-9０-９・･-]+)$/)?.[1]||v.number;
        if(entry.invoice || entry.p.invoice_summary) {
            const fact={...(entry.invoice || {summary:entry.p.invoice_summary,source_url:entry.p.record_url,sources:entry.p.invoice_sources}),vehicle_record_id:v.id};
            const a=invoiceLink(fact);
            const content=fact.summary.replace(/^\d{4}\/\d{2}\/\d{2}\s*/,'').replace(/\s+実施$/,'');
            a.replaceChildren(node('span',compact?'実施':'実施済み','ip-cal-event-type'),
                node(compact?'span':'strong',v.number+(compact?' '+content:'')));
            if(!compact)a.append(node('span',content));
            if(small&&view==='calendar'){a.classList.add('ip-month-event-lines');a.replaceChildren(node('span',shortNumber),node('span','整備'));}
            if(small&&view==='year'){a.classList.add('ip-year-event-lines');a.replaceChildren(node('span',shortNumber+' 実施','ip-year-event-heading'),node('span',content,'ip-year-event-detail'));}
            a.title=v.number+' ／ '+fact.summary+' ／ 詳細を見る';
            a.setAttribute('aria-label',a.title);
            a.classList.add('ip-cal-event');a.dataset.event='actual';
            if(compact)a.classList.add('ip-cal-event-compact');
            return a;
        }
        const button=node('button',undefined,'ip-cal-event');button.type='button';button.dataset.event=entry.type;
        const due=entry.type==='expiry'?deadlineState(entry.p):'';if(due)button.dataset.due=due;
        if(compact){button.classList.add('ip-cal-event-compact');button.append(node('span',deadlineLabels[due]||(entry.type==='booking'?'予約':entry.type==='actual'?'実施':entry.type==='previous_expiry'?'旧満了':'満了'),'ip-cal-event-type'),node('span',v.number+' '+shortKinds[entry.p.kind]));}
        else button.append(node('span',eventLabels[entry.type],'ip-cal-event-type'),node('strong',v.number),node('span',labels[entry.p.kind]+' · '+(entry.p.status==='completed'?'実施済み':states[entry.p.display_state])));
        if(small&&view==='calendar'){button.classList.add('ip-month-event-lines');button.replaceChildren(node('span',shortNumber),node('span',shortKinds[entry.p.kind]));}
        if(small&&view==='year'){button.classList.add('ip-year-event-lines');button.replaceChildren(node('span',shortNumber+' '+(deadlineLabels[due]||states[entry.p.display_state]||eventLabels[entry.type]),'ip-year-event-heading'),node('span',labels[entry.p.kind]+(entry.p.factory?' '+entry.p.factory:''),'ip-year-event-detail'));}
        if(!compact&&due)button.append(node('span',deadlineLabels[due],'ip-deadline-label'));
        if(!compact&&entry.type==='booking'&&entry.p.factory)button.append(node('small',entry.p.factory));
        button.setAttribute('aria-label',entry.day+' '+eventLabels[entry.type]+' '+v.number+' '+labels[entry.p.kind]+(due?' '+deadlineLabels[due]:''));
        button.title=(due?deadlineLabels[due]+' ／ ':'')+entry.day+' '+eventLabels[entry.type]+' '+v.number+' '+labels[entry.p.kind]+' ／ '+states[entry.p.display_state]+(entry.p.factory?' ／ '+entry.p.factory:'');
        button.addEventListener('click',()=>{const dialog=document.querySelector('#inspection-plan-events');if(dialog?.open)dialog.close();edit(entry.p,v);});return button;
    }
    let yearFocusKey = '';
    function yearEdgeDirection(start, end, maximum) {
        if (!start || !end || maximum < 1) return 0;
        const dx=end.x-start.x,dy=end.y-start.y;
        if(Math.abs(dx)<72 || Math.abs(dx)<Math.abs(dy)*2.5) return 0;
        return dx<0&&start.left>=maximum-2?1:dx>0&&start.left<=2?-1:0;
    }
    function yearGestureAxis(dx,dy) {
        if(Math.max(Math.abs(dx),Math.abs(dy))<10)return '';
        return Math.abs(dx)>=Math.abs(dy)*2?'x':'y';
    }
    function bindYearTouchAxis(scroll) {
        let origin=null,axis='',suppress=false,releaseTimer=null,lockedLeft=null,unlockTimer=null;
        const finish=()=>{
            if(axis==='y'&&origin){lockedLeft=origin.left;scroll.scrollLeft=lockedLeft;clearTimeout(unlockTimer);unlockTimer=setTimeout(()=>{lockedLeft=null;},400);}
            if(axis==='x'){scroll.style.scrollSnapType='';scroll.dataset.yearTouchAxis='';scroll.dispatchEvent(new Event('scroll'));releaseTimer=setTimeout(()=>{suppress=false;releaseTimer=null;},350);}
            origin=null;axis='';
        };
        scroll.addEventListener('touchstart',event=>{
            finish();clearTimeout(unlockTimer);lockedLeft=null;if(releaseTimer!==null){clearTimeout(releaseTimer);releaseTimer=null;}suppress=false;
            if(event.touches.length!==1)return;
            const t=event.touches[0];origin={x:t.clientX,y:t.clientY,left:scroll.scrollLeft,top:scroll.scrollTop};
        },{passive:true});
        scroll.addEventListener('touchmove',event=>{
            if(!origin)return;
            if(event.touches.length!==1){finish();clearTimeout(unlockTimer);lockedLeft=null;return;}
            const t=event.touches[0],dx=t.clientX-origin.x,dy=t.clientY-origin.y;
            if(!axis)axis=yearGestureAxis(dx,dy);
            if(axis==='y'){lockedLeft=origin.left;scroll.scrollLeft=origin.left;return;} // Keep native vertical pan but reject horizontal drift.
            if(axis!=='x')return;
            if(!event.cancelable){axis='y';lockedLeft=origin.left;scroll.scrollLeft=origin.left;return;}
            event.preventDefault();suppress=true;scroll.dataset.yearTouchAxis='x';scroll.style.scrollSnapType='none';
            scroll.scrollLeft=origin.left-dx;scroll.scrollTop=origin.top;
        },{passive:false});
        scroll.addEventListener('scroll',()=>{if(lockedLeft!==null&&Math.abs(scroll.scrollLeft-lockedLeft)>1)scroll.scrollLeft=lockedLeft;if(axis==='x'&&origin&&scroll.scrollTop!==origin.top)scroll.scrollTop=origin.top;},{passive:true});
        scroll.addEventListener('touchend',finish,{passive:true});
        scroll.addEventListener('touchcancel',finish,{passive:true});
        scroll.addEventListener('click',event=>{if(suppress){event.preventDefault();event.stopPropagation();}},{capture:true});
    }
    function bindYearEdgeSwipe(scroll, months) {
        let start=null, moved=false, pending=false, suppressClick=false;
        scroll.addEventListener('touchstart',event=>{
            start=null;moved=false;
            if(event.touches.length!==1||yearNavigationPending||activeLoad||pending||event.target?.closest('button,a,input,select,textarea,[role="button"]'))return;
            const t=event.touches[0];start={x:t.clientX,y:t.clientY,left:scroll.scrollLeft,axis:''};
        },{passive:true});
        scroll.addEventListener('touchmove',event=>{if(event.touches.length!==1){start=null;return;}if(start){moved=true;const t=event.touches[0];if(!start.axis)start.axis=yearGestureAxis(t.clientX-start.x,t.clientY-start.y);}},{passive:true});
        scroll.addEventListener('touchcancel',()=>{start=null;},{passive:true});
        scroll.addEventListener('touchend',async event=>{
            const origin=start;start=null;
            if(!origin||origin.axis!=='x'||!moved||pending||yearNavigationPending||activeLoad||event.changedTouches.length!==1||view!=='year'||!scroll.isConnected)return;
            const t=event.changedTouches[0],direction=yearEdgeDirection(origin,{x:t.clientX,y:t.clientY},scroll.scrollWidth-scroll.clientWidth);
            if(!direction)return;
            const target=shiftedMonth(direction>0?months.at(-1):months[0],direction);
            if(!validMonth(target))return;
            pending=true;suppressClick=true;event.preventDefault();
            // Keep the old grid in place until the authorized scope load succeeds.
            try{await navigateMonth(target);}finally{pending=false;setTimeout(()=>{suppressClick=false;},350);}
        },{passive:false});
        scroll.addEventListener('click',event=>{if(suppressClick){event.preventDefault();event.stopPropagation();}},{capture:true});
    }
    function drawYearCalendar(rows, months) {
        const root=planner.querySelector('[data-plan-year-calendar]');
        const previousLeft=root.firstElementChild?.scrollLeft||0,previousTop=root.firstElementChild?.scrollTop||0;
        root.replaceChildren();
        const scroll=node('div',undefined,'ip-year-days-scroll');scroll.tabIndex=0;
        scroll.setAttribute('role','region');scroll.setAttribute('aria-label','月別・日別の点検計画');
        const grid=node('div',undefined,'ip-year-days-grid');
        const byMonth=months.map(mon=>calendarEntries(rows,mon));
        grid.append(node('div','日','ip-year-day-label ip-year-head'));
        months.forEach(mon=>{const h=node('h3',Number(mon.slice(5))+'月','ip-year-month-head');h.dataset.month=mon;h.title=mon;h.setAttribute('aria-label',mon);h.append(node('small',mon.slice(0,4)+'年'));if(mon===localMonth())h.classList.add('is-current');grid.append(h);});
        for(let day=1;day<=31;day++) {
            grid.append(node('div',day+'日','ip-year-day-label'));
            months.forEach((mon,index)=>{
                const [year,month]=mon.split('-').map(Number),cell=node('div',undefined,'ip-year-day-cell');
                const valid=day<=new Date(year,month,0).getDate();
                if(!valid){cell.classList.add('is-outside');cell.setAttribute('aria-label',mon+'には'+day+'日はありません');grid.append(cell);return;}
                const date=mon+'-'+String(day).padStart(2,'0');cell.dataset.date=date;cell.setAttribute('aria-label',date);
                if(date===data.today){cell.classList.add('is-today');cell.setAttribute('aria-current','date');}
                const entries=byMonth[index].filter(e=>e.day===date);
                entries.slice(0,entries.length>3?2:3).forEach(e=>cell.append(calendarEvent(e,true)));
                if(entries.length>3){const more=node('button','＋'+(entries.length-2)+'件','ip-cal-more');more.type='button';more.setAttribute('aria-label',date+'の予定をすべて表示');more.addEventListener('click',()=>openEntries(date+' の予定・実績',entries));cell.append(more);}
                grid.append(cell);
            });
        }
        grid.append(node('div','日付未定','ip-year-day-label'));
        months.forEach(mon=>{const cell=node('div',undefined,'ip-year-day-cell');rows.filter(p=>p.planned_month===mon&&!p.reservation_date&&p.status!=='completed').forEach(p=>{const v=data.vehicles.find(v=>v.id===p.vehicle_record_id),button=node('button',v.number+' '+shortKinds[p.kind],'ip-chip');button.type='button';button.setAttribute('aria-label',mon+' 日付未定 '+v.number+' '+labels[p.kind]);button.addEventListener('click',()=>edit(p,v));cell.append(button);});grid.append(cell);});
        scroll.append(grid);root.append(scroll);scroll.scrollLeft=previousLeft;scroll.scrollTop=previousTop;
        const headers=[...grid.querySelectorAll('.ip-year-month-head')];
        let settled;
        const monthLeft=h=>Math.max(0,h.offsetLeft-grid.offsetLeft-grid.querySelector('.ip-year-head').offsetWidth);
        scroll.addEventListener('scroll',()=>{clearTimeout(settled);settled=setTimeout(()=>{
            if(view!=='year'||!scroll.isConnected||scroll.dataset.yearTouchAxis==='x')return;
            const selectedHead=headers.find(h=>h.dataset.month===yearCursor),maximum=Math.max(0,scroll.scrollWidth-scroll.clientWidth);
            // At the final columns several selected months share the same clamped position.
            if(selectedHead&&Math.abs(Math.min(monthLeft(selectedHead),maximum)-scroll.scrollLeft)<=2)return;
            const nearest=headers.reduce((a,b)=>Math.abs(monthLeft(a)-scroll.scrollLeft)<=Math.abs(monthLeft(b)-scroll.scrollLeft)?a:b);
            if(nearest){const targetLeft=Math.min(monthLeft(nearest),maximum);if(Math.abs(scroll.scrollLeft-targetLeft)>1)scroll.scrollLeft=targetLeft;showYearMonth(nearest.dataset.month);}
        },120);},{passive:true});
        const key=months.join(',');
        bindYearTouchAxis(scroll);
        bindYearEdgeSwipe(scroll,months);
        const fresh=yearFocusKey!==key;yearFocusKey=key;
        const target=yearTarget||(fresh?(months.includes(localMonth())?localMonth():monthInput.value):yearCursor);
        yearTarget='';
        requestAnimationFrame(()=>{
            if(view!=='year'||!scroll.isConnected)return;
            const dayWidth=grid.querySelector('.ip-year-head').offsetWidth;
            scroll.style.scrollPaddingLeft=dayWidth+'px';
            const head=headers.find(h=>h.dataset.month===target);
            if(head){scroll.scrollLeft=monthLeft(head);showYearMonth(head.dataset.month);}
        });
    }
    function drawCalendar(rows) {
        const root=planner.querySelector('[data-plan-calendar]');root.replaceChildren();
        const mon=filters.elements.month.value,entries=calendarEntries(rows,mon),[year,m]=mon.split('-').map(Number);
        const legend=node('div',undefined,'ip-cal-legend');
        for(const type of ['booking','expiry','actual']){const item=node('span',eventLabels[type]);item.dataset.event=type;legend.append(item);}root.append(legend);
        const unscheduled=rows.filter(p=>!p.reservation_date&&p.status!=='completed'&&p.planned_month===mon).sort((a,b)=>(a.expiry_date||'9999').localeCompare(b.expiry_date||'9999')||a.vehicle_record_id-b.vehicle_record_id);
        const pending=node('section',undefined,'ip-cal-pending');pending.setAttribute('aria-label','予約日未定の予定');
        pending.append(node('h3','予約日未定 '+unscheduled.length+'件'));pending.title='表示月の予約日が未登録の予定';
        if(unscheduled.length){
            const cards=node('div',undefined,'ip-cal-pending-items');
            unscheduled.forEach(p=>{
                const v=data.vehicles.find(v=>v.id===p.vehicle_record_id),b=node('button',undefined,'ip-cal-pending-item');b.type='button';
                const due=deadlineState(p),status=p.status==='candidate'?'予定未登録':'予約未登録';
                const detail=(p.expiry_date?'車検証満了日 '+shortDate(p.expiry_date):labels[p.kind])+' · '+status;
                if(due){b.dataset.due=due;b.append(node('span',deadlineLabels[due],'ip-deadline-label'));}
                b.append(node('strong',v.number),node('span',detail));b.title=v.number+' ／ '+(p.expiry_date?'車検証満了日 '+p.expiry_date:labels[p.kind])+' ／ '+status+(due?' ／ '+deadlineLabels[due]:'');
                b.setAttribute('aria-label',b.title);b.addEventListener('click',()=>edit(p,v));cards.append(b);
            });pending.append(cards);
        }else pending.append(node('p','予約日が未定の予定はありません。'));
        root.append(periodControl);
        const grid=node('div',undefined,'ip-cal-grid'),offset=(new Date(year,m-1,1).getDay()+6)%7,days=new Date(year,m,0).getDate();
        grid.setAttribute('aria-label',mon+' 日別の予定');grid.style.setProperty('--ip-weeks',Math.ceil((days+offset)/7));
        for(const [index,weekday] of ['月','火','水','木','金','土','日'].entries()){const label=node('div',weekday,'ip-cal-weekday');label.dataset.weekday=String((index+1)%7);grid.append(label);}
        for(let index=0;index<Math.ceil((days+offset)/7)*7;index++) {
            const n=index-offset+1,cell=node('section',undefined,'ip-cal-day');cell.dataset.weekday=String((index+1)%7);
            if(n<1||n>days){cell.classList.add('ip-cal-outside');cell.setAttribute('aria-hidden','true');grid.append(cell);continue;}
            const day=mon+'-'+String(n).padStart(2,'0'),events=entries.filter(e=>e.day===day),header=node('div',undefined,'ip-cal-day-head');
            const dateButton=node('button',String(n),'ip-cal-date');dateButton.type='button';dateButton.disabled=!data.can_edit||!data.vehicles.length;
            dateButton.setAttribute('aria-label',day+'の予定を追加');dateButton.addEventListener('click',()=>newPlan(null,mon,day));header.append(dateButton);
            const booked=new Set(events.filter(e=>e.type==='booking'&&e.p.status!=='completed').map(e=>e.p.vehicle_record_id)).size;
            if(booked)header.append(node('span','入庫 '+booked+'台','ip-cal-day-count'));
            cell.append(header);cell.dataset.date=day;cell.setAttribute('aria-label',day);cell.classList.toggle('ip-cal-today',day===data.today);if(day===data.today)dateButton.setAttribute('aria-current','date');cell.classList.toggle('ip-cal-no-events',!events.length);
            cell.append(node('span',day+'（'+['日','月','火','水','木','金','土'][new Date(year,m-1,n).getDay()]+'）','ip-cal-mobile-date'));
            const items=node('div',undefined,'ip-cal-items');cell.append(items);calendarDays.set(cell,events);events.forEach(e=>items.append(calendarEvent(e)));grid.append(cell);
        }
        root.append(grid,pending);
        requestAnimationFrame(fitCalendar);
        if(!entries.length)root.append(node('p',hasActiveFilters()?'この条件に該当する点検はありません。':'この月の日付付きの予定・実績はありません。','ip-cal-empty'));
    }
    // Mobile browser chrome changes visualViewport.height while scrolling.
    // Keep the first usable height for this width, and measure the grid in
    // unscrolled layout coordinates so scrolling cannot grow the month grid.
    let mobileCalendarViewport = null;
    function stableMobileCalendarHeight(grid) {
        const width = window.innerWidth;
        if (!mobileCalendarViewport || mobileCalendarViewport.width !== width) {
            mobileCalendarViewport = {width, height: window.DkssViewport?.height()
                ?? Math.min(window.innerHeight, window.visualViewport?.height || window.innerHeight)};
        }
        let top = grid.getBoundingClientRect().top + window.scrollY;
        for (let parent = grid.parentElement; parent; parent = parent.parentElement) {
            if (parent !== document.scrollingElement) top += parent.scrollTop;
        }
        return Math.max(280, mobileCalendarViewport.height - Math.max(0, top) - 12
            - (document.body.classList.contains('ip-mobile-workspace') ? 72 : 0));
    }
    window.addEventListener('orientationchange', () => { mobileCalendarViewport = null; });
    function fitCalendar() {
        if(view!=='calendar')return;
        const grid=planner.querySelector('.ip-cal-grid');if(!grid)return;
        const mobile=window.matchMedia('(max-width:700px)').matches;
        const available=remainingHeight(grid)-footerHeight()-32-extraHeight();
        const flow=mobile||available<300;
        grid.dataset.flowLayout=String(flow&&!mobile);
        grid.style.height=flow?'auto':available+'px';
        if(mobile){
            grid.style.setProperty('--ip-mobile-calendar-height',stableMobileCalendarHeight(grid)+'px');
        }
        for(const cell of grid.querySelectorAll('[data-date]')) {
            const entries=calendarDays.get(cell)||[],items=cell.querySelector('.ip-cal-items');items.replaceChildren();
            const head=cell.querySelector('.ip-cal-day-head');
            const room=Math.max(0,cell.clientHeight-head.offsetHeight-2);
            const eventHeight=mobile&&room<28?18:28;
            const available=mobile?Math.max(0,Math.floor((room+2)/(eventHeight+2))):Math.max(0,Math.floor((cell.clientHeight-head.offsetHeight-8)/22));
            const limit=entries.length>available?(mobile?Math.max(0,Math.floor((room-24+2)/(eventHeight+2))):Math.max(0,available-1)):available;
            entries.slice(0,limit).forEach(entry=>{const event=calendarEvent(entry,true);if(mobile&&eventHeight===18)event.classList.add('ip-cal-event-tight');items.append(event);});
            if(entries.length>limit){const more=node('button','＋'+(entries.length-limit)+'件','ip-cal-more');more.type='button';more.setAttribute('aria-label',cell.dataset.date+'の予定をすべて表示');more.addEventListener('click',()=>openEntries(cell.dataset.date+' の予定・実績',entries));items.append(more);}
        }
    }
    // Use the app's scrolling viewport, including the space below the grid.
    function remainingHeight(element) {
        const main=planner.closest('.main-content');
        const viewport=window.DkssViewport?.height() ?? Math.min(window.innerHeight,window.visualViewport?.height||window.innerHeight);
        const bottom=Math.min(viewport,main?main.getBoundingClientRect().bottom:viewport);
        // getBoundingClientRect() already includes document and container scrolling.
        return Math.max(0,bottom-Math.max(0,element.getBoundingClientRect().top));
    }
    function footerHeight() {
        return Math.max(...[...planner.querySelectorAll(':scope > details')].map(d=>d.querySelector('summary').offsetHeight),0)+12;
    }
    function extraHeight() {
        const empty=view==='calendar'?planner.querySelector('.ip-cal-empty'):null,action=planner.querySelector('[data-empty-action]');
        return (empty?empty.offsetHeight+8:0)+(action&&!action.hidden?action.offsetHeight+8:0)+(document.body.classList.contains('ip-mobile-workspace')?72:0);
    }
    function fitTable() {
        const scroll=planner.querySelector('.ip-grid-scroll');
        if(view==='calendar'||window.matchMedia('(max-width:700px)').matches){scroll.style.maxHeight='';return;}
        const available=remainingHeight(scroll)-footerHeight()-32-extraHeight();
        scroll.style.maxHeight=available<240?'':available+'px';
    }
    function fitLayout(){fitTable();fitCalendar();}
    let fitFrame;
    const scheduleFit=()=>{cancelAnimationFrame(fitFrame);fitFrame=requestAnimationFrame(fitLayout);};
    window.addEventListener('resize',scheduleFit);
    window.visualViewport?.addEventListener('resize',scheduleFit);
    // Recalculate when filters wrap or the sidebar changes the available width.
    const calendarResize=new ResizeObserver(()=>{cancelAnimationFrame(fitFrame);fitFrame=requestAnimationFrame(fitLayout);});
    calendarResize.observe(filters);
    calendarResize.observe(planner.querySelector('[data-plan-bulk]'));
    function comparePlans(a,b) {
        const rank=p=>p.status==='completed'?3:p.display_state==='awaiting'||(p.expiry_date&&p.expiry_date<=data.today)?0:!p.reservation_date?1:2;
        return rank(a)-rank(b)||(a.expiry_date||a.reservation_date||a.planned_month).localeCompare(b.expiry_date||b.reservation_date||b.planned_month)||a.vehicle_record_id-b.vehicle_record_id;
    }
    function hasActiveFilters() { return !!(kind||state||filters.elements.search.value||focus); }
    function draw() {
        if (!data) return;
        const filtered=hasActiveFilters();
        if(view!=='year')yearFocusKey='';
        planner.dataset.view=view;
        periodHome.append(periodControl);
        const selectedMonth=filters.elements.month.value;
        planner.querySelector('[data-period-title]').textContent=view==='year'?fiscalYear(yearCursor||selectedMonth)+'年度':(view==='calendar'?'':Number(selectedMonth.slice(0,4))+'年')+Number(selectedMonth.slice(5))+'月';
        periodControl.querySelector('[data-period="-1"]').setAttribute('aria-label','前の月');
        periodControl.querySelector('[data-period="1"]').setAttribute('aria-label','次の月');
        const period=periodRows(), rows=visiblePlans();
        const visibleIds=new Set(rows.map(p=>p.vehicle_record_id));
        const search=norm(filters.elements.search.value);
        const invoiceRows=(data.invoice_actuals||[]).filter(f=>!kind&&
            (view==='year'||!f.performed_date||f.performed_date.slice(0,7)===filters.elements.month.value)&&
            data.vehicles.some(v=>v.id===f.vehicle_record_id&&(!focus||v.id===focus)&&matchesSearch(v,f)));
        if(!state||state==='completed')invoiceRows.forEach(f=>visibleIds.add(f.vehicle_record_id));
        const vehicles=data.vehicles.filter(v=>(!focus||v.id===focus)&&(!search||matchesSearch(v)||visibleIds.has(v.id))&&(!state||visibleIds.has(v.id)));
        selected=new Set([...selected].filter(id=>vehicles.some(v=>v.id===id)));
        planner.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(view===b.dataset.view)));planner.querySelector('[data-plan-view-toggle]').setAttribute('aria-label','表示形式：'+({month:'一覧',calendar:'月',year:'年間'}[view])+'。変更');
        const filterSummary=planner.querySelector('[data-plan-filter-summary]');
        if(filterSummary){const active=[filters.elements.office.selectedOptions[0]?.textContent,filters.elements.search.value,kind?labels[kind]:'',state?states[state]:''].filter(Boolean);filterSummary.textContent='絞り込み：'+(active.join('・')||'すべて');filterSummary.title=filterSummary.textContent;const activeLine=planner.querySelector('[data-plan-active-filter]');activeLine.textContent=active.join('・');activeLine.title=activeLine.textContent;const count=Number(!!kind)+Number(!!state)+Number(!!filters.elements.search.value)+Number(!!focus);const badge=planner.querySelector('[data-plan-filter-count]');badge.textContent=String(count);badge.hidden=!count;}

        planner.querySelectorAll('[data-kind]').forEach(b=>b.setAttribute('aria-pressed',String(kind===b.dataset.kind)));
        const focusButton=planner.querySelector('[data-plan-focus]');focusButton.hidden=!focus;focusButton.textContent='対象車両の絞込を解除 ×';
        const counts=planner.querySelector('[data-plan-states]');counts.replaceChildren();
        for(const [key,label] of [['','すべて'],...Object.entries(states)]) {
            const count=period.filter(p=>key?p.display_state===key:true).length + ((!key||key==='completed')?invoiceRows.length:0);
            const b=node('button',(stateMarks[key]?stateMarks[key]+' ':'')+label+' '+count+'件');b.type='button';b.dataset.state=key;b.setAttribute('aria-pressed',String(state===key));
            b.addEventListener('click',()=>{state=key;draw();});counts.append(b);
        }
        const year=monthYear(), months=Array.from({length:12},(_,i)=>`${year+(i>=9?1:0)}-${String((i+3)%12+1).padStart(2,'0')}`);
        const bulkMonth=planner.querySelector('[data-plan-bulk-month]'),old=bulkMonth.value;bulkMonth.replaceChildren();
        months.forEach(m=>{const o=node('option',m);o.value=m;bulkMonth.append(o);});bulkMonth.value=months.includes(old)?old:filters.elements.month.value;
        const head=planner.querySelector('[data-plan-grid-head]'),body=planner.querySelector('[data-plan-grid-body]');head.replaceChildren();body.replaceChildren();
        const hr=node('tr'),allCell=node('th'),all=node('input');all.type='checkbox';all.disabled=!data.can_edit;all.setAttribute('aria-label','表示中の車両を全選択');
        const targetVehicles=view==='year'?vehicles:vehicles.filter(v=>visibleIds.has(v.id));
        all.checked=!!targetVehicles.length&&targetVehicles.every(v=>selected.has(v.id));
        all.addEventListener('change',()=>{selected=all.checked?new Set(targetVehicles.map(v=>v.id)):new Set();draw();});allCell.append(all);hr.append(allCell);
        const columns=view==='year'?['車両・営業所',...months.map(m=>Number(m.slice(5))+'月')]:['ナンバープレート','予定・実績'];
        columns.forEach((label,i)=>{const th=node('th',label);if(view==='year'&&months[i-1]===localMonth())th.classList.add('ip-current-month');hr.append(th);});head.append(hr);
        planner.querySelector('.ip-grid-scroll').hidden=view==='calendar';
        planner.querySelector('[data-plan-calendar]').hidden=view!=='calendar';
        if(view==='calendar')drawCalendar(rows);
        const yearRoot=planner.querySelector('[data-plan-year-calendar]');yearRoot.hidden=view!=='year';
        const tableDetails=planner.querySelector('[data-plan-vehicle-table]');
        const tableSummary=planner.querySelector('[data-plan-vehicle-summary]');
        tableSummary.hidden=view!=='year';
        if(view!=='year')tableDetails.open=true;
        else {if(!yearFocusKey)tableDetails.open=false;drawYearCalendar(rows,months);}

        planner.querySelector('.ip-grid').classList.toggle('ip-month-table',view==='month');
        planner.querySelector('.ip-grid').classList.toggle('ip-year-table',view==='year');
        if(view==='year') {
            for(const v of vehicles) {
                const tr=node('tr');tr.append(checkbox(v),vehicleCell(v));
                for(const mon of months) {
                    const td=node('td');if(mon===localMonth())td.classList.add('ip-current-month');td.append(node('span',mon,'ip-mobile-month'));
                    const items=rows.filter(p=>p.vehicle_record_id===v.id&&(p.planned_month===mon||p.performed_date?.slice(0,7)===mon)).sort(comparePlans);
                    const stack=node('div',undefined,'ip-year-items');
                    items.slice(0,items.length>3?2:3).forEach(p=>{
                        const expiryCandidate=p.kind==='vehicle_inspection'&&p.status==='candidate'&&p.expiry_date;
                        const b=p.invoice_summary?invoiceLink({summary:p.invoice_summary,source_url:p.record_url,sources:p.invoice_sources}):node('button',stateMarks[p.display_state]+' '+shortKinds[p.kind],'ip-chip');b.classList.toggle('ip-expiry-candidate',expiryCandidate);b.type='button';b.dataset.status=p.status;b.dataset.state=p.display_state;
                        b.title=(expiryCandidate?'車検証満了日を基に表示 ／ 予定未登録（予約なし）':labels[p.kind]+' ／ '+states[p.display_state])+(p.source==='maintenance'?' ／ 実施月 ':' ／ 予定月 ')+p.planned_month+(p.reservation_date?' ／ 予約 '+p.reservation_date:'')+(p.expiry_date?' ／ 満了 '+p.expiry_date:'')+(p.performed_date?' ／ 実施 '+p.performed_date:'');
                        b.setAttribute('aria-label',v.number+' '+mon+' '+b.title);if(!p.invoice_summary)b.addEventListener('click',()=>edit(p,v));stack.append(b);
                    });
                    if(items.length>3){const more=node('button','＋'+(items.length-2)+'件','ip-year-more');more.type='button';more.addEventListener('click',()=>openEntries(v.number+' ／ '+mon,items.map(p=>({p,day:p.performed_date||p.reservation_date||mon,type:p.status==='completed'?'actual':p.expiry_date?'expiry':'booking'}))));stack.append(more);}
                    if(!items.length){if(data.can_edit){const add=node('button','＋','ip-cell-add');add.type='button';add.setAttribute('aria-label',v.number+' '+mon+'の予定を追加');add.addEventListener('click',()=>newPlan(v,mon));stack.append(add);}else stack.append(node('span','—','ip-year-empty'));}
                    invoiceFacts(v,mon).forEach(f=>stack.append(invoiceLink(f)));
                    td.append(stack);tr.append(td);
                }body.append(tr);
            }
        } else {
            for(const p of rows.sort(comparePlans)) {
                const v=data.vehicles.find(v=>v.id===p.vehicle_record_id),tr=node('tr');tr.append(checkbox(v),vehicleCell(v));
                const cell=node('td',undefined,'ip-plan-summary-cell');
                const actual=p.status==='completed',date=actual?p.performed_date:p.reservation_date;
                const content=actual&&p.source==='maintenance'&&p.note?p.note:labels[p.kind];
                const when=date?shortDate(date):p.planned_month;
                const label=(stateMarks[p.display_state]||'')+' '+when+' '+content;
                const b=p.invoice_summary?invoiceLink({summary:p.invoice_summary,source_url:p.record_url,sources:p.invoice_sources}):node('button',label,'ip-chip ip-plan-summary');
                if(!p.invoice_summary){b.type='button';b.dataset.status=p.status;b.dataset.state=p.display_state;
                    b.title=label+' ／ '+(states[p.display_state]||'確認が必要')+(p.factory?' ／ '+p.factory:'')+(actual?' ／ 書類'+(p.document_status||'未確認'):'');
                    b.setAttribute('aria-label',v.number+' '+b.title+' 詳細');b.addEventListener('click',()=>edit(p,v));}
                cell.append(b);
                const due=deadlineState(p);if(due)cell.append(node('span',deadlineLabels[due],'ip-deadline-label'));
                if(!actual&&!p.reservation_date)cell.append(node('small',p.status==='candidate'?'予定未登録':'予約日未定'));
                tr.append(cell);body.append(tr);
                Array.from(tr.children).forEach((td,i)=>{td.dataset.label=['選択',...columns][i];});
            }
        }
        if(view==='month') {
            for(const v of vehicles) {
                const facts=[...invoiceFacts(v,filters.elements.month.value),...invoiceFacts(v)];
                for(const fact of facts) {
                    const tr=node('tr');tr.append(checkbox(v),vehicleCell(v));
                    const td=node('td');td.colSpan=columns.length-1;td.append(invoiceLink(fact));
                    tr.append(td);body.append(tr);
                }
            }
        }
        if(!body.children.length){const tr=node('tr'),td=node('td',data.needs_office?'営業所を選択してください。':filtered?'この条件に該当する点検はありません。':'この期間の予定・実績はありません。','ip-empty');td.colSpan=columns.length+1;tr.append(td);body.append(tr);}
        const missing=data.missing.filter(p=>(!kind||p.kind===kind)&&vehicles.some(v=>v.id===p.vehicle_record_id));
        planner.querySelector('[data-plan-missing-count]').textContent='基準未設定 '+missing.length+'件';
        const list=planner.querySelector('[data-plan-missing]');list.replaceChildren();missing.forEach(p=>{const v=data.vehicles.find(v=>v.id===p.vehicle_record_id);list.append(node('li',v.number+' ／ '+labels[p.kind]+'：'+p.reason));});
        planner.querySelector('[data-plan-status]').textContent=data.needs_office?'所属営業所が未設定です。':(view==='year'?year+'年度（4月〜翌3月） ／ ':'')+vehicles.length+'台 ／ 対象'+period.length+'件（登録済み'+period.filter(p=>p.status!=='candidate').length+'件・予定未登録'+period.filter(p=>p.status==='candidate').length+'件）'+(state?' ／ 絞込後'+rows.length+'件':'')+' ／ 整備実績'+invoiceRows.filter(f=>vehicles.some(v=>v.id===f.vehicle_record_id)).length+'件';
        planner.querySelector('[data-plan-add]').hidden=!data.can_edit||!data.vehicles.length;
        selectionChanged();
        planner.querySelector('[data-empty-action]').hidden=!!(rows.length||((!state||state==='completed')&&invoiceRows.length))||data.needs_office||view==='year';
        planner.querySelector('[data-empty-add]').hidden=!data.can_edit||!data.vehicles.length;
        planner.querySelector('[data-clear-filters]').hidden=!filtered;planner.querySelector('[data-plan-clear-mobile]').hidden=!filtered;
        planner.querySelector('[data-empty-message]').hidden=filtered;
        planner.querySelector('[data-empty-message]').textContent=filtered?'この条件に該当する点検はありません。':'予定を追加するか、基準未設定の車両を確認してください。';
        const url=new URL(location.href);url.search='';
        const office=filters.elements.office.value;url.searchParams.set('scope',office==='__company'?'company':'office');if(office&&office!=='__company')url.searchParams.set('office',office);
        for(const [k,v] of Object.entries({month:filters.elements.month.value,view,kind,state,q:filters.elements.search.value,vehicle_id:focus||''}))if(v)url.searchParams.set(k,v);
        history.replaceState(null,'',url);
        document.querySelectorAll('form[action="/demo/role"] input[name="checklist_return"]').forEach(input=>{input.value=url.pathname+url.search;});
        const exportLink=planner.querySelector('[data-plan-export]');
        const exportURL=new URL('/vehicle/inspection-plans/export.xlsx',location.origin);
        exportURL.search=url.search;
        exportURL.searchParams.set('year',monthYear());
        exportLink.href=exportURL.pathname+exportURL.search;planner.querySelector('[data-plan-export-mobile]').href=exportLink.href;

        renderSearchResults();
        requestAnimationFrame(fitLayout);
    }
    async function load(targetMonth=monthInput.value) {
        const seq=++loadNumber;error(planner,'[data-planner-error]');
        const params=new URLSearchParams({month:targetMonth,year:fiscalYear(targetMonth)});
        if(initialized){const office=filters.elements.office.value;params.set('scope',office==='__company'?'company':'office');if(office&&office!=='__company')params.set('office',office);if(focus)params.set('vehicle_id',focus);}
        else {for(const k of ['scope','office','vehicle_id'])if(args[k])params.set(k,args[k]);}
        activeLoad=seq;let value;
        try{value=await api('?'+params);}finally{if(activeLoad===seq)activeLoad=0;}
        if(seq!==loadNumber)return;data=value;const changed=committedMonth!==targetMonth;monthInput.value=targetMonth;committedMonth=targetMonth;if(initialized&&view==='year')yearTarget=targetMonth;if(changed)selected.clear();
        if(!initialized){const select=filters.elements.office;select.replaceChildren();for(const [val,label] of [['','営業所を選択'],['__company','会社全体'],...data.offices.map(o=>[o,o])]){const o=node('option',label);o.value=val;select.append(o);}select.value=data.scope==='company'?'__company':data.office;initialized=true;}
        draw();
    }
    const safeLoad=()=>load().catch(e=>error(planner,'[data-planner-error]',e.message));
    filters.addEventListener('submit',e=>{e.preventDefault();safeLoad();});
    filters.elements.office.addEventListener('change',()=>{focus=null;selected.clear();safeLoad();});
    filters.elements.search.addEventListener('input',()=>{draw();renderSearchResults();});
    filters.elements.search.addEventListener('keydown',handleSearchKey);
    monthInput.addEventListener('change',()=>{const target=monthInput.value;monthInput.value=committedMonth;if(validMonth(target))navigateMonth(target);});
    const yearPicker=planner.querySelector('[data-year-month-picker]');
    yearPicker.addEventListener('click',()=>{try{yearPicker.showPicker?.();}catch(_){}});
    yearPicker.addEventListener('change',()=>{const target=yearPicker.value;yearPicker.value=yearCursor||committedMonth;navigateMonth(target);});
    planner.querySelector('[data-plan-today]').addEventListener('click',()=>navigateMonth(localMonth()));
    planner.querySelector('[data-plan-focus]').addEventListener('click',()=>{focus=null;safeLoad();});
    planner.querySelectorAll('[data-kind]').forEach(b=>b.addEventListener('click',()=>{kind=b.dataset.kind;selected.clear();draw();}));
    planner.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>{view=b.dataset.view;selected.clear();draw();if(viewDialog?.matches(':popover-open')){viewDialog.hidePopover();planner.querySelector('[data-plan-view-toggle]').focus();}}));
    planner.querySelectorAll('[data-period]').forEach(b=>b.addEventListener('click',()=>{
        navigateMonth(shiftedMonth(view==='year'?(yearCursor||monthInput.value):monthInput.value,Number(b.dataset.period)));
    }));
    const newDialog=document.querySelector('#inspection-plan-new'),newForm=newDialog.querySelector('form');
    let newData = null, newScope = 'vehicle', newLoading = false;
    function targetVehicles() {
        if (!newData) return [];
        return newData.vehicles.filter(v => newScope === 'company' || (newScope === 'office'
            ? v.office === newForm.elements.office.value
            : v.id === Number(newForm.elements.vehicle.value)));
    }
    function refreshNewTargets() {
        newDialog.querySelectorAll('[data-new-scope]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.newScope === newScope)));
        newDialog.querySelector('[data-new-office]').hidden = newScope !== 'office';
        newDialog.querySelector('[data-new-vehicle]').hidden = newScope !== 'vehicle';
        newForm.elements.vehicle.required = newScope === 'vehicle';
        newForm.elements.office.required = newScope === 'office';
        newDialog.querySelector('[data-new-target-count]').textContent = targetVehicles().length + '台が対象';
    }
    async function newPlan(v=null,mon=filters.elements.month.value,day='') {
        if (newLoading) return;
        newLoading = true;
        try {
            newData = await api('?' + new URLSearchParams({scope:'company',month:mon,form:'add'}));
            newScope = 'vehicle'; newForm.dataset.reservation = day;
            const select = newForm.elements.vehicle; select.replaceChildren();
            newData.vehicles.forEach(v => {const o=node('option',v.number);o.value=v.id;select.append(o);});
            if (v || focus) select.value = String(v?.id || focus);
            const offices = newForm.elements.office; offices.replaceChildren();
            [...new Set(newData.vehicles.map(v=>v.office))].sort().forEach(office => {const o=node('option',office);o.value=office;offices.append(o);});
            const office = v?.office || (data.office || newData.vehicles.find(v=>v.id===Number(select.value))?.office);
            if (office) offices.value = office;
            newForm.elements.kind.value = kind || '3month'; newForm.elements.month.value = mon;
            newForm.elements.reservation_date.value=day;
            for(const key of ['factory','note'])newForm.elements[key].value='';
            error(newDialog,'[data-new-error]');
            refreshNewTargets(); newDialog.showModal();
        } catch (e) { window.alert(e.message); }
        finally { newLoading = false; }
    }
    newDialog.querySelectorAll('[data-new-scope]').forEach(button=>button.addEventListener('click',()=>{newScope=button.dataset.newScope;refreshNewTargets();}));
    newForm.elements.office.addEventListener('change',refreshNewTargets);
    newForm.elements.vehicle.addEventListener('change',()=>{
        const v=newData.vehicles.find(v=>v.id===Number(newForm.elements.vehicle.value));
        if(v)newForm.elements.office.value=v.office;
        refreshNewTargets();
    });
    planner.querySelector('[data-clear-filters]').addEventListener('click',()=>{kind='';state='';focus=null;filters.elements.search.value='';selected.clear();safeLoad();});
    planner.querySelector('[data-plan-search-toggle]').addEventListener('click',openSearch);
    planner.querySelector('[data-plan-view-toggle]').addEventListener('click',()=>{syncFilterPresentation();if(viewDialog.matches(':popover-open')){viewDialog.hidePopover();return;}
        const rect=planner.querySelector('[data-plan-view-toggle]').getBoundingClientRect();
        viewDialog.showPopover();const box=viewDialog.getBoundingClientRect();
        viewDialog.style.left=Math.max(8,Math.min(rect.right-box.width,window.innerWidth-box.width-8))+'px';
        viewDialog.style.top=Math.max(8,Math.min(rect.bottom+6,window.innerHeight-box.height-8))+'px';
        viewSwitch.querySelector('[aria-pressed="true"]')?.focus();});
    planner.querySelector('[data-plan-filter-toggle]').addEventListener('click',()=>openFilterPanel());
    planner.querySelector('[data-plan-clear-mobile]').addEventListener('click',()=>planner.querySelector('[data-clear-filters]').click());
    planner.querySelector('[data-empty-add]').addEventListener('click',()=>newPlan());
    planner.querySelector('[data-plan-add]').addEventListener('click',()=>newPlan());
    newDialog.querySelectorAll('[data-new-close]').forEach(b=>b.addEventListener('click',()=>newDialog.close()));
    newForm.addEventListener('submit', async e => {
        e.preventDefault();
        if(!newForm.reportValidity())return;
        const vehicles = targetVehicles(), k = newForm.elements.kind.value, mon = newForm.elements.month.value;
        if(!vehicles.length){window.alert('対象の車両を選択してください。');return;}
        // Refresh plans for the selected month/year before deciding which vehicles need a new plan.
        const submitButton = newForm.querySelector('[type=submit]');
        if(submitButton.disabled)return;
        submitButton.disabled = true;
        try {
            const latest = await api('?' + new URLSearchParams({scope:'company',month:mon}));
            const selectedIds = new Set(vehicles.map(v=>v.id));
            const targets = latest.vehicles.filter(v=>newScope==='company'||(newScope==='office'?v.office===newForm.elements.office.value:selectedIds.has(v.id)));
            const rowFor = v => {
                const existing = k === 'ad_hoc' ? null : latest.plans.find(p=>p.vehicle_record_id===v.id&&p.kind===k&&p.planned_month===mon);
                return existing || {id:null,version:0,kind:k,vehicle_record_id:v.id,planned_month:mon,
                    period_key:mon,reservation_date:newForm.dataset.reservation?.slice(0,7)===mon?newForm.dataset.reservation:'',source:'manual',status:'candidate'};
            };
            if(!targets.length)throw new Error('対象車両の情報が変わりました。開き直してください。');
            const existingRows=targets.map(rowFor).filter(p=>!['planned','completed'].includes(p.status));
            if(!existingRows.length)throw new Error('登録済みの予定・実績があります。一覧の該当する予定から変更してください。');
            const values=Object.fromEntries(new FormData(newForm));
            const changes=existingRows.map(p=>({...p,status:'planned',reservation_date:values.reservation_date||p.reservation_date||'',factory:values.factory||'',note:values.note||''}));
            if(changes.length>1000)throw new Error('一括登録は1000台までです。営業所単位で登録してください。');
            await saveChangesHere(changes);
            newDialog.close();await finishPlanSave();
        } catch(e){error(newDialog,'[data-new-error]',e.message);}
        finally { submitButton.disabled = false; }
    });
    planner.querySelector('[data-plan-generate]').addEventListener('click',async()=>{
        try{const rows=visiblePlans().filter(p=>selected.has(p.vehicle_record_id)&&p.status==='candidate');if(!rows.length)throw new Error('登録する候補のある車両を選択してください。');await showReview(rows.map(p=>({...p,status:'planned'})));}catch(e){error(planner,'[data-planner-error]',e.message);}
    });
    planner.querySelector('[data-plan-bulk-apply]').addEventListener('click',async()=>{
        try{const mon=planner.querySelector('[data-plan-bulk-month]').value,reservation=planner.querySelector('[data-plan-bulk-date]').value,factory=planner.querySelector('[data-plan-bulk-factory]').value.trim();if(!reservation&&!factory)throw new Error('予約日か実施先を入力してください。空欄は現在の値を維持します。');const rows=visiblePlans().filter(p=>selected.has(p.vehicle_record_id)&&p.planned_month===mon&&['candidate','planned'].includes(p.status));if(!rows.length)throw new Error('変更する予定のある車両と月を選択してください。');await showReview(rows.map(p=>({...p,reservation_date:reservation||p.reservation_date,factory:factory||p.factory,status:'planned'})));}catch(e){error(planner,'[data-planner-error]',e.message);}
    });
    safeLoad();
})();
