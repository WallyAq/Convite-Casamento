(() => {
  const dialog = document.querySelector('.information');
  const content = document.querySelector('#information-description');
  const title = document.querySelector('#information-title');
  dialog.classList.add('feature-area');
  const esc = escapeHTML;
  const labels = { available: 'Disponível', reserved: 'Reservado', unavailable: 'Indisponível' };
  let guest = null, settings = {}, view = '', opening = 0, busy = false, authError = '';
  const money = cents => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
  async function request(url, method = 'GET', body) {
    let response;
    try { response = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Convite' },
      body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' }); }
    catch { throw new Error('Não foi possível conectar. Verifique sua conexão e tente novamente.'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || 'Não foi possível concluir. Tente novamente.');
      error.status = response.status; throw error;
    }
    return data;
  }
  let ready = Promise.resolve();
  function consumeInviteLink() {
    const linkToken = new URLSearchParams(location.hash.slice(1)).get('convite');
    if (!linkToken) return false;
    history.replaceState(null, '', location.pathname + location.search);
    // Serializa trocas de convite para a última resposta definir o cookie correto.
    ready = ready.then(async () => {
      guest = null; authError = '';
      try { guest = await request('/api/guest/session', 'POST', { token: linkToken }); }
      catch (error) { authError = error.message; }
    });
    return true;
  }
  consumeInviteLink();
  function welcome() {
    return guest ? `<div class="guest-welcome"><p>Este convite é para</p><strong>${esc(guest.name)}</strong></div>` : '';
  }
  async function identifyGuest() {
    if (authError) { guest = null; return; }
    try { guest = await request('/api/guest/me'); }
    catch (error) { if (error.status !== 401) throw error; guest = null; }
  }
  const giftList = () => request(guest ? '/api/guest/gifts' : '/api/gifts');
  function accessPrompt() {
    content.innerHTML = `<p>${esc(authError || 'Para confirmar sua presença, abra o convite individual que o casal enviou para você.')}</p>
      <p class="feature-note">Você pode consultar a lista de presentes pelo link geral do convite.</p>
      <button class="feature-button" data-switch="presentes">Ver lista de presentes</button>
      <p class="feature-note">Para cadastrar convidados e presentes, <a href="/admin">acesse o painel do casal</a>.</p>`;
  }
  function notice(message, error = false) {
    const box = content.querySelector('[data-message]');
    if (box) { box.textContent = message; box.classList.toggle('error', error); }
  }
  function whatsapp(kind) {
    if (!settings.whatsapp) return '<p class="feature-note">O casal ainda não informou um WhatsApp para contato.</p>';
    const message = kind === 'gift'
      ? `Olá! Sou ${guest.name} e escolhi o presente ${guest.gift.name} para o casamento de ${settings.couple_name}. ❤️`
      : `Olá! Aqui é ${guest.name}. Sobre o casamento de ${settings.couple_name}: ${guest.status === 'confirmed' ? `confirmo minha presença${guest.companions.length ? ` com ${guest.companions.length} acompanhante(s): ${guest.companions.join(', ')}` : ' sem acompanhantes'}.` : 'infelizmente não poderei comparecer.'}`;
    return `<a class="feature-button" href="https://wa.me/${encodeURIComponent(settings.whatsapp)}?text=${encodeURIComponent(message)}" target="_blank" rel="noopener noreferrer">Avisar o casal pelo WhatsApp</a><p class="feature-note">O WhatsApp será aberto com a mensagem pronta. Toque em enviar para avisar o casal.</p>`;
  }
  function rsvp() {
    content.innerHTML = `${welcome()}<div data-message class="feature-message" role="status" aria-live="polite"></div>
      <form id="rsvp-form"><fieldset><legend>Podemos contar com você?</legend>
      <label class="inline-label"><input type="radio" name="status" value="confirmed" required ${guest.status === 'confirmed' ? 'checked' : ''}> Sim, estarei presente</label>
      <label class="inline-label"><input type="radio" name="status" value="declined" required ${guest.status === 'declined' ? 'checked' : ''}> Infelizmente não poderei ir</label></fieldset>
      <div data-companion-section ${guest.status !== 'confirmed' ? 'hidden' : ''}>
      <label>Quantos acompanhantes irão com você? (até ${guest.max_companions})
      <select name="count">${Array.from({ length: guest.max_companions + 1 }, (_, i) => `<option value="${i}" ${i === guest.companions.length ? 'selected' : ''}>${i === 0 ? 'Sem acompanhantes' : i}</option>`).join('')}</select></label>
      <div data-companion-names class="form-stack"></div></div>
      <button class="feature-button primary" type="submit">Salvar resposta</button></form>
      <div class="guest-actions" data-whatsapp>${guest.status !== 'pending' ? whatsapp('rsvp') : ''}</div>
      <p class="feature-note">${guest.status !== 'pending' ? 'Sua resposta está registrada. Você pode atualizá-la acima.' : 'Sua resposta será salva ao tocar em “Salvar resposta”.'}</p>
      <button type="button" class="feature-button" data-switch="presentes">Ver lista de presentes</button>`;
    const form = content.querySelector('form');
    let companionNames = [...guest.companions];
    const renderNames = () => {
      const confirmed = form.elements.status.value === 'confirmed';
      content.querySelector('[data-companion-section]').hidden = !confirmed;
      const count = Number(form.elements.count.value);
      content.querySelector('[data-companion-names]').innerHTML = confirmed ? Array.from({ length: count }, (_, i) =>
        `<label>Nome do acompanhante ${i + 1}<input name="companion" data-index="${i}" required minlength="2" maxlength="150" value="${esc(companionNames[i] || '')}" autocomplete="off"></label>`).join('') : '';
    };
    form.addEventListener('input', event => { if (event.target.name === 'companion') companionNames[Number(event.target.dataset.index)] = event.target.value; });
    form.addEventListener('change', event => { if (['status','count'].includes(event.target.name)) renderNames(); });
    renderNames();
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (busy) return;
      busy = true; const button = form.querySelector('button'); button.disabled = true;
      try {
        const status = form.elements.status.value;
        guest = await request('/api/guest/rsvp', 'PUT', { status, expected_guest_id: guest.id,
          companions: status === 'confirmed' ? [...form.querySelectorAll('[name=companion]')].map(input => input.value.trim()) : [] });
        rsvp(); notice(guest.status === 'confirmed' ? 'Presença confirmada! Sua resposta foi registrada com carinho.' : 'Resposta registrada. Obrigado por avisar o casal.');
      } catch (error) { notice(error.message, true); }
      finally { busy = false; button.disabled = false; }
    });
  }
  function renderGifts(gifts) {
    const grid = content.querySelector('[data-gift-grid]');
    if (!grid) return;
    grid.innerHTML = gifts.length ? gifts.map(item => `<article class="gift-card">
      ${item.image_url ? `<img src="${esc(item.image_url)}" alt="${esc(item.name)}" loading="lazy" referrerpolicy="no-referrer">` : '<div class="gift-placeholder" aria-label="Presente sem foto">♡</div>'}
      <div class="gift-body"><span class="badge ${item.status}">${item.mine ? 'Sua escolha' : labels[item.status]}</span>
      <h3>${esc(item.name)}</h3><p>${esc(item.description)}</p>
      ${item.price_cents !== null ? `<p>${esc(money(item.price_cents))}</p>` : ''}
      ${item.external_url ? `<a href="${esc(item.external_url)}" target="_blank" rel="noopener noreferrer">Ver detalhes na loja ↗</a>` : ''}
      <button class="feature-button primary" ${guest ? `data-reserve="${item.id}"` : 'data-require-invite'} ${guest?.gift || item.status !== 'available' || busy ? 'disabled' : ''}>${item.mine ? 'Escolha registrada' : item.status === 'available' ? 'Escolher este presente' : labels[item.status]}</button></div></article>`).join('')
      : '<p>A lista de presentes está sendo preparada pelo casal. Volte em breve.</p>';
    grid.querySelectorAll('img').forEach(img => img.addEventListener('error', () => {
      const fallback = document.createElement('div'); fallback.className = 'gift-placeholder'; fallback.textContent = '♡'; fallback.setAttribute('aria-label', 'Imagem indisponível'); img.replaceWith(fallback);
    }, { once: true }));
  }
  async function gifts() {
    content.innerHTML = `${welcome()}<div data-message class="feature-message" role="status" aria-live="polite"></div>
      <div data-selection>${guest?.gift ? `<p>Você escolheu <strong>${esc(guest.gift.name)}</strong>. Para trocar, entre em contato com o casal.</p>${whatsapp('gift')}` : guest ? '<p>Escolha um presente com carinho. Cada convidado pode reservar um item.</p>' : '<p>Presentes escolhidos pelo casal para a nova casa.</p><p class="feature-note">Você pode ver todos os itens abaixo. Para registrar sua escolha e reservar um presente, abra seu convite individual enviado pelo casal.</p>'}</div>
      <p class="feature-note">A reserva não realiza uma compra. A disponibilidade é atualizada a cada 8 segundos.</p>
      <div class="gift-grid" data-gift-grid aria-busy="true"><p>Carregando presentes…</p></div>
      <div class="guest-actions"><button class="feature-button" data-switch="confirmacao">Confirmar presença</button></div>
      ${!guest ? '<p class="feature-note">É do casal? <a href="/admin">Entre no painel para cadastrar os presentes</a>.</p>' : ''}`;
    renderGifts(await giftList());
    content.querySelector('[data-gift-grid]')?.setAttribute('aria-busy', 'false');
  }
  window.openGuestArea = async kind => {
    view = kind; const run = ++opening;
    title.textContent = kind === 'presentes' ? 'Lista de presentes' : 'Confirmação de presença';
    content.innerHTML = '<p role="status">Carregando seu convite…</p>';
    if (!dialog.open) dialog.showModal();
    try {
      await ready;
      [, settings] = await Promise.all([identifyGuest(), request('/api/settings')]);
      if (run !== opening || !dialog.open) return;
      if (kind === 'presentes') await gifts(); else if (guest) rsvp(); else accessPrompt();
    } catch (error) {
      if (run === opening) content.innerHTML = `<p class="feature-message error" role="alert">${esc(error.message)}</p><button class="feature-button" data-switch="${kind}">Tentar novamente</button>`;
    }
  };
  window.addEventListener('hashchange', () => {
    if (consumeInviteLink() && dialog.open) void window.openGuestArea(view);
  });
  content.addEventListener('click', async event => {
    const switcher = event.target.closest('[data-switch]');
    if (switcher && !busy) { void window.openGuestArea(switcher.dataset.switch); return; }
    if (event.target.closest('[data-require-invite]')) {
      notice('Para reservar este presente em seu nome, abra o convite individual que o casal enviou para você.');
      content.querySelector('[data-message]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    const button = event.target.closest('[data-reserve]');
    if (!button || busy || button.disabled) return;
    if (!confirm('Deseja reservar este presente? Para trocar depois, será necessário falar com o casal.')) return;
    busy = true;
    content.querySelectorAll('[data-reserve]').forEach(b => { b.disabled = true; });
    try {
      guest = await request('/api/guest/reservation', 'POST', { gift_id: Number(button.dataset.reserve), expected_guest_id: guest.id });
      busy = false; await gifts(); notice('Sua escolha foi registrada! Obrigado pelo carinho.');
    } catch (error) {
      busy = false;
      notice(error.message, true);
      try { await identifyGuest(); if (!guest) { await gifts(); notice(error.message, true); } else renderGifts(await giftList()); } catch { /* Keep the actionable error visible. */ }
    } finally { busy = false; }
  });
  setInterval(async () => {
    if (!dialog.open || view !== 'presentes' || busy || document.hidden || content.querySelector('[data-gift-grid]')?.contains(document.activeElement)) return;
    const run = opening, previousGuestId = guest?.id;
    try {
      if (guest) await identifyGuest();
      if (run !== opening || !dialog.open || view !== 'presentes') return;
      if (guest?.id !== previousGuestId) await gifts(); else renderGifts(await giftList());
    }
    catch (error) { notice(error.message, true); }
  }, 8000);
})();
