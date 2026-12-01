(() => {
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const normalize = value => String(value).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const labels = { pending: 'Sem resposta', confirmed: 'Confirmou', declined: 'Recusou', available: 'Disponível', reserved: 'Reservado', unavailable: 'Indisponível' };
  let data = { guests: [], gifts: [] }, authenticated = false, refreshing = false, mutating = false, editKind = '', editId = null;
  let setupToken = new URLSearchParams(location.hash.slice(1)).get('configurar');
  if (setupToken) history.replaceState(null, '', location.pathname + location.search);
  const money = cents => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
  function replaceList(selector, html) {
    const container = $(selector), active = document.activeElement;
    const signature = container.contains(active) && active.matches('button') ? JSON.stringify(active.dataset) : null;
    if (container.innerHTML === html) return;
    container.innerHTML = html;
    if (signature) [...container.querySelectorAll('button')].find(button => JSON.stringify(button.dataset) === signature)?.focus({ preventScroll: true });
  }
  function message(value, error = false, local = false) {
    const box = $(local ? '#editor-message' : '#message'); box.textContent = value; box.classList.toggle('error', error);
  }
  function showLogin() {
    authenticated = false; data = { guests: [], gifts: [] };
    $('#dashboard').hidden = true; $('#logout').hidden = true; $('#login-section').hidden = false; $('#loading').hidden = true;
    $('#guest-list').replaceChildren(); $('#gift-list').replaceChildren(); $('#summary').replaceChildren();
    $('#editor').close(); $('#link-dialog').close();
    $('#editor-form').replaceChildren(); $('#invite-link').value = '';
  }
  async function api(url, method = 'GET', body, raw = false) {
    let response;
    try { response = await fetch(url, { method, headers: { 'X-Requested-With': 'Convite', 'Content-Type': raw ? 'application/octet-stream' : 'application/json' },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body), cache: 'no-store' }); }
    catch { throw new Error('Não foi possível conectar. Verifique sua conexão e tente novamente.'); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 && !url.endsWith('/login')) showLogin();
      throw new Error(result.error || 'Não foi possível concluir. Tente novamente.');
    }
    return result;
  }
  function renderGuests() {
    const query = normalize($('#guest-search').value), filter = $('#guest-filter').value;
    const rows = data.guests.filter(g => normalize(g.name).includes(query) && (!filter || g.status === filter));
    replaceList('#guest-list', rows.map(g => `<article class="admin-entry"><div class="entry-details"><h3>${esc(g.name)}</h3><span class="badge ${g.status}">${labels[g.status]}</span>
      <p>${esc(g.phone || 'Telefone não informado')} · Limite: ${g.max_companions} acompanhante(s)</p>
      ${g.companions.length ? `<p>Acompanhantes: ${g.companions.map(esc).join(', ')}</p>` : ''}
      <p>Presente: ${esc(g.gift_name || 'Nenhum escolhido')}</p></div>
      <div class="button-row"><button class="feature-button" data-copy="${g.id}">Copiar convite</button><button class="feature-button" data-edit="guests" data-id="${g.id}">Editar</button><button class="feature-button" data-rotate="${g.id}">Renovar link</button><button class="feature-button danger" data-delete="guests" data-id="${g.id}">Excluir</button></div></article>`).join('') || '<p>Nenhum convidado encontrado.</p>');
  }
  function renderGifts() {
    const query = normalize($('#gift-search').value), filter = $('#gift-filter').value;
    const rows = data.gifts.filter(g => normalize(g.name).includes(query) && (!filter || g.status === filter));
    replaceList('#gift-list', rows.map(g => {
      const owner = data.guests.find(guest => guest.id === g.guest_id);
      return `<article class="admin-entry"><div class="entry-details"><h3>${esc(g.name)}</h3><span class="badge ${g.status}">${labels[g.status]}</span>
        ${!g.active && g.status === 'reserved' ? '<span class="badge unavailable">Desativado</span>' : ''}
        <p>${esc(g.description)}</p>${g.price_cents !== null ? `<p>${esc(money(g.price_cents))}</p>` : ''}
        ${owner ? `<p>Escolhido por ${esc(owner.name)}</p>` : ''}</div>
        <div class="button-row"><button class="feature-button" data-edit="gifts" data-id="${g.id}">Editar</button><button class="feature-button" data-toggle="${g.id}">${g.active ? 'Desativar' : 'Ativar'}</button>
        ${g.status === 'reserved' ? `<button class="feature-button" data-release="${g.id}">Liberar reserva</button>` : ''}
        <button class="feature-button danger" data-delete="gifts" data-id="${g.id}">Excluir</button></div></article>`;
    }).join('') || '<p>Nenhum presente encontrado.</p>');
  }
  function renderSummary() {
    const summary = data.summary;
    $('#summary').innerHTML = [ ['total','Convites cadastrados'], ['confirmed','Confirmaram'], ['declined','Recusaram'], ['pending','Sem resposta'], ['attendees','Pessoas confirmadas¹'], ['available_gifts','Presentes disponíveis'], ['reserved_gifts','Presentes reservados'] ]
      .map(([key, label]) => `<div class="summary-card"><strong>${summary[key]}</strong><span>${label}</span></div>`).join('');
  }
  async function refresh(initial = false) {
    if (refreshing || !authenticated) return;
    refreshing = true;
    try {
      data = await api('/api/admin/overview'); renderSummary(); renderGuests(); renderGifts();
      if (initial) {
        const form = $('#settings-form'); form.elements.couple_name.value = data.settings.couple_name; form.elements.whatsapp.value = data.settings.whatsapp;
      }
      $('#sync-status').textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR')}. Atualização automática a cada 8 segundos. ¹ Inclui acompanhantes.`;
    } catch (error) { $('#sync-status').textContent = `Atualização interrompida: ${error.message} Nova tentativa em 8 segundos.`; }
    finally { refreshing = false; }
  }
  function editor(kind, item = null) {
    editKind = kind; editId = item?.id || null; message('', false, true);
    $('#editor-title').textContent = `${item ? 'Editar' : 'Adicionar'} ${kind === 'guests' ? 'convidado' : 'presente'}`;
    const name = `<label>Nome<input name="name" required minlength="2" maxlength="150" value="${esc(item?.name)}"></label>`;
    $('#editor-form').innerHTML = name + (kind === 'guests'
      ? `<label>Telefone com DDD (outros países: comece com +)<input type="tel" name="phone" maxlength="30" value="${esc(item?.phone)}"></label><label>Acompanhantes permitidos<input type="number" name="max_companions" required min="0" max="20" step="1" value="${item?.max_companions || 0}"></label><p class="feature-note">Números locais recebem o código do Brasil (+55). Nomes ou telefones repetidos são bloqueados. Para homônimos, inclua um sobrenome ou identificador no nome.</p>`
      : `<label>Descrição<textarea name="description" maxlength="2000" rows="3">${esc(item?.description)}</textarea></label><label>URL da imagem<input type="url" name="image_url" maxlength="2000" placeholder="https://…" value="${esc(item?.image_url)}"></label><label>Valor em reais (opcional)<input type="text" name="price" inputmode="decimal" placeholder="199,90" value="${item?.price_cents != null ? (item.price_cents / 100).toFixed(2).replace('.', ',') : ''}"></label><label>Link externo (opcional)<input type="url" name="external_url" maxlength="2000" placeholder="https://…" value="${esc(item?.external_url)}"></label><label class="inline-label"><input type="checkbox" name="active" ${!item || item.active ? 'checked' : ''}> Presente ativo</label><p class="feature-note">Desativar um presente impede novas reservas. Uma reserva existente permanece registrada.</p>`)
      + '<div class="button-row"><button class="feature-button primary" type="submit">Salvar</button><button class="feature-button" type="button" data-cancel>Cancelar</button></div>';
    $('#editor').showModal(); $('#editor-form input').focus({ preventScroll: true });
    $('#editor').scrollTop = 0;
  }
  async function mutation(action, success, local = false) {
    if (mutating) return;
    mutating = true;
    const buttons = [...document.querySelectorAll('#dashboard button, #editor button')];
    buttons.forEach(button => { button.disabled = true; });
    try { await action(); if (local) $('#editor').close(); message(success); await refresh(); }
    catch (error) { message(error.message, true, local && $('#editor').open); }
    finally { mutating = false; buttons.forEach(button => { button.disabled = false; }); }
  }
  $('#login-form').addEventListener('submit', async event => {
    event.preventDefault(); const button = event.currentTarget.querySelector('button'); button.disabled = true;
    try {
      const form = event.currentTarget;
      await api('/api/admin/login', 'POST', { username: form.elements.username.value, password: form.elements.password.value });
      form.elements.password.value = ''; authenticated = true;
      $('#login-section').hidden = true; $('#dashboard').hidden = false; $('#logout').hidden = false;
      message(''); await refresh(true);
    } catch (error) { message(error.message, true); }
    finally { button.disabled = false; }
  });
  $('#setup-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget, button = form.querySelector('button');
    if (form.elements.password.value !== form.elements.confirmation.value) { message('As senhas precisam ser iguais.', true); return; }
    button.disabled = true;
    try {
      await api('/api/admin/setup', 'POST', { token: setupToken, username: form.elements.username.value, password: form.elements.password.value });
      setupToken = null; form.reset(); $('#setup-section').hidden = true; showLogin();
      message('Acesso criado! Entrem com o usuário e a senha escolhidos.');
      $('#login-form [name=username]').focus();
    } catch (error) { message(error.message, true); }
    finally { button.disabled = false; }
  });
  $('#logout').addEventListener('click', async () => {
    try { await api('/api/admin/logout', 'POST', {}); showLogin(); message('Sessão encerrada.'); }
    catch (error) { message(error.message, true); }
  });
  $('#editor-form').addEventListener('submit', event => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (editKind === 'guests') body.max_companions = Number(body.max_companions);
    else body.active = event.currentTarget.elements.active.checked;
    void mutation(() => api(`/api/admin/${editKind}${editId ? `/${editId}` : ''}`, editId ? 'PUT' : 'POST', body), 'Alterações salvas.', true);
  });
  $('#settings-form').addEventListener('submit', event => {
    event.preventDefault(); const body = Object.fromEntries(new FormData(event.currentTarget));
    void mutation(() => api('/api/admin/settings', 'PUT', body), 'Contato do casal salvo.');
  });
  for (const selector of ['#guest-search','#guest-filter','#gift-search','#gift-filter']) {
    $(selector).addEventListener(selector.endsWith('search') ? 'input' : 'change', () => selector.startsWith('#guest') ? renderGuests() : renderGifts());
  }
  document.querySelectorAll('[data-import]').forEach(form => form.addEventListener('submit', event => {
    event.preventDefault(); const file = form.elements.file.files[0]; if (!file) return;
    const format = file.name.split('.').pop().toLowerCase();
    if (!['csv','xlsx'].includes(format) || file.size > 2 * 1024 * 1024) { message('Envie CSV ou Excel .xlsx de até 2 MB.', true); return; }
    void mutation(async () => {
      const result = await api(`/api/admin/${form.dataset.import}/import?format=${format}`, 'POST', await file.arrayBuffer(), true);
      form.reset(); message(`${result.imported} registro(s) importado(s).`);
    }, 'Importação concluída.');
  }));
  document.addEventListener('click', async event => {
    const button = event.target.closest('button'); if (!button || button.disabled) return;
    if (button.hasAttribute('data-cancel')) { $('#editor').close(); return; }
    if (button.dataset.tab) {
      for (const tab of ['guests','gifts','settings']) $(`#${tab}-panel`).hidden = tab !== button.dataset.tab;
      document.querySelectorAll('[data-tab]').forEach(tab => tab.setAttribute('aria-pressed', String(tab === button))); return;
    }
    if (button.dataset.new) { editor(button.dataset.new); return; }
    if (button.dataset.edit) { editor(button.dataset.edit, data[button.dataset.edit].find(item => item.id === Number(button.dataset.id))); return; }
    if (button.dataset.copy) {
      const guest = data.guests.find(g => g.id === Number(button.dataset.copy));
      const link = `${location.origin}/#convite=${guest.access_token}`;
      try { await navigator.clipboard.writeText(link); message(`Convite de ${guest.name} copiado.`); }
      catch { $('#invite-link').value = link; $('#link-dialog').showModal(); $('#invite-link').select(); }
      return;
    }
    if (button.dataset.delete) {
      const kind = button.dataset.delete;
      if (!confirm(`Excluir este ${kind === 'guests' ? 'convidado e suas respostas' : 'presente'}? A reserva vinculada também será removida. Esta ação não pode ser desfeita.`)) return;
      void mutation(() => api(`/api/admin/${kind}/${button.dataset.id}`, 'DELETE'), 'Registro excluído.'); return;
    }
    if (button.dataset.rotate) {
      if (!confirm('Renovar o link? O link anterior deixará de funcionar imediatamente. Depois, copie e envie o novo convite.')) return;
      void mutation(() => api(`/api/admin/guests/${button.dataset.rotate}/rotate-link`, 'POST', {}), 'Link renovado. Copie e envie o novo convite.'); return;
    }
    if (button.dataset.release) {
      if (!confirm('Liberar esta reserva? O convidado perderá a escolha e o presente poderá ser reservado novamente, se estiver ativo.')) return;
      void mutation(() => api(`/api/admin/gifts/${button.dataset.release}/reservation`, 'DELETE'), 'Reserva liberada.'); return;
    }
    if (button.dataset.toggle) {
      const gift = data.gifts.find(g => g.id === Number(button.dataset.toggle));
      void mutation(() => api(`/api/admin/gifts/${gift.id}`, 'PUT', { ...gift, price: gift.price_cents == null ? '' : (gift.price_cents / 100).toFixed(2), active: !gift.active }), 'Disponibilidade atualizada.'); return;
    }
    if (button.dataset.template) {
      const csv = button.dataset.template === 'guests' ? 'nome;telefone;acompanhantes\r\nNome completo;5585999999999;1\r\n'
        : 'nome;descricao;imagem;valor;link;ativo\r\nJogo de pratos;Para nossa casa;;199,90;;sim\r\n';
      const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a'); link.href = url; link.download = `modelo-${button.dataset.template}.csv`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });
  $('#editor').addEventListener('cancel', event => { if (mutating) event.preventDefault(); });
  setInterval(() => {
    if (authenticated && !document.hidden && !mutating && !$('#editor').open) void refresh();
  }, 8000);
  (async () => {
    if (setupToken) { $('#setup-section').hidden = false; $('#loading').hidden = true; return; }
    try {
      await api('/api/admin/session'); authenticated = true; $('#dashboard').hidden = false; $('#logout').hidden = false; await refresh(true);
    } catch (error) { showLogin(); if (!error.message.includes('Entre no painel')) message(error.message, true); }
    finally { $('#loading').hidden = true; }
  })();
})();
