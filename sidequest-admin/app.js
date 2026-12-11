// The catalog manager. It talks to Supabase with the signed-in person's own
// session, so every change is allowed or refused by the database's rules
// (public.catalog_admins), not by this page.
import {
  FILTERS, SLEEVE_NAMES, THEME_COLORS, MAX_IMAGE_BYTES,
  filterGames, health, imageType, artPath, buildRow,
} from './catalog.js';

const COLUMNS = 'id,name,tagline,headline,description,name_pt,tagline_pt,headline_pt,description_pt,' +
  'min_players,max_players,min_minutes,max_minutes,min_age,theme_color,bgg_id,base_game_id,art_path,' +
  'sleeves,sleeves_verified';
const BUCKET = 'box-art';

/** Builds an element. Text goes in as text, never as HTML. */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function start(client, root, supabaseUrl) {
  const coverUrl = (path) => `${supabaseUrl}/storage/v1/object/public/${BUCKET}/${path}`;
  const S = {
    games: [], filter: 'all', query: '', editing: null, // editing: { game, isNew }
    notice: null, busy: false,
  };

  const say = (text, kind = 'ok') => { S.notice = { text, kind }; render(); };
  const fail = (e) => say(e?.message ?? String(e), 'bad');

  // ---------------------------------------------------------------- sign in
  async function boot() {
    const { data } = await client.auth.getSession();
    client.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') route();
    });
    await route(data.session);
  }

  async function route(known) {
    const session = known ?? (await client.auth.getSession()).data.session;
    if (!session) return renderLogin();
    const { data, error } = await client.from('catalog_admins').select('user_id').maybeSingle();
    if (error || !data) return renderNoAccess(session.user.email);
    await loadGames();
    render();
  }

  function renderLogin(message) {
    const email = h('input', { type: 'email', autocomplete: 'username', required: true });
    const password = h('input', { type: 'password', autocomplete: 'current-password', required: true });
    const error = h('p', { class: 'bad' }, message);
    root.replaceChildren(h('main', { class: 'card narrow' },
      h('h1', {}, 'Sidequest catalog'),
      h('p', { class: 'muted' }, 'Sign in with your Sidequest account.'),
      h('form', {
        onsubmit: async (ev) => {
          ev.preventDefault();
          const { error: e } = await client.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
          if (e) renderLogin('That email and password did not work.');
        },
      },
      h('label', {}, 'Email', email), h('label', {}, 'Password', password), error,
      h('button', { class: 'primary', type: 'submit' }, 'Sign in'))));
  }

  function renderNoAccess(email) {
    root.replaceChildren(h('main', { class: 'card narrow' },
      h('h1', {}, 'No access'),
      h('p', {}, `${email} is not allowed to manage the catalog.`),
      h('button', { onclick: () => client.auth.signOut() }, 'Sign out')));
  }

  // ------------------------------------------------------------------- data
  async function loadGames() {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await client.from('games').select(COLUMNS).order('name').range(from, from + 999);
      if (error) throw error;
      all.push(...data);
      if (data.length < 1000) break;
    }
    S.games = all;
  }

  const byId = (id) => S.games.find((g) => g.id === id);
  const sortGames = () => S.games.sort((a, b) => a.name.localeCompare(b.name));

  // -------------------------------------------------------------- main page
  function render() {
    const pageY = window.scrollY;
    const listY = document.getElementById('list')?.scrollTop ?? 0;
    const asideY = document.getElementById('editor')?.scrollTop ?? 0;
    const counts = health(S.games);
    const shown = filterGames(S.games, S.query, S.filter);
    const search = h('input', {
      type: 'search', placeholder: 'Search by name', value: S.query,
      oninput: (e) => { S.query = e.target.value; renderList(); },
    });
    const list = h('div', { class: 'list', id: 'list' });
    root.replaceChildren(...[
      h('header', { class: 'top' },
        h('h1', {}, 'Sidequest catalog'),
        h('span', { class: 'muted' }, `${S.games.length} games`),
        h('span', { class: 'grow' }),
        h('button', { class: 'primary', onclick: () => openEditor(null) }, 'New game'),
        h('button', { onclick: () => client.auth.signOut() }, 'Sign out')),
      S.notice && h('p', { class: `notice ${S.notice.kind}`, role: 'status' }, S.notice.text),
      h('div', { class: 'chips' }, FILTERS.map(([key, label]) =>
        h('button', {
          class: `chip${S.filter === key ? ' on' : ''}`, 'aria-pressed': String(S.filter === key),
          onclick: () => { S.filter = key; render(); },
        }, `${label} `, h('b', {}, counts[key])))),
      search,
      h('div', { class: 'cols' }, list, h('aside', { id: 'editor' }, S.editing ? editor() : h('p', { class: 'muted' }, 'Pick a game to edit it.')))].filter(Boolean));
    renderList(shown);
    // Rebuilding the page must not send the person back to the top.
    document.getElementById('list').scrollTop = listY;
    document.getElementById('editor').scrollTop = asideY;
    window.scrollTo(0, pageY);
  }

  function renderList(preset) {
    const shown = preset ?? filterGames(S.games, S.query, S.filter);
    const list = document.getElementById('list');
    if (!list) return;
    const rows = shown.slice(0, 300).map((g) => h('button', {
      class: `row${S.editing?.game.id === g.id ? ' on' : ''}`, onclick: () => openEditor(g.id),
    },
    g.art_path ? h('img', { src: coverUrl(g.art_path), alt: '', loading: 'lazy', width: 40, height: 40 }) : h('span', { class: 'thumb' }),
    h('span', { class: 'name' }, g.name, g.base_game_id && h('small', {}, ' · expansion')),
    h('span', { class: 'flags' }, !g.art_path && h('i', {}, 'cover'), !g.name_pt && h('i', {}, 'pt'), !g.sleeves?.length && h('i', {}, 'sleeves'))));
    list.replaceChildren(...rows, ...[
      shown.length > 300 && h('p', { class: 'muted' }, `Showing 300 of ${shown.length}. Search to narrow it.`),
      shown.length === 0 && h('p', { class: 'muted' }, 'Nothing matches.'),
    ].filter(Boolean));
  }

  function openEditor(id) {
    S.notice = null;
    if (id) S.editing = { game: structuredClone(byId(id)), isNew: false };
    else S.editing = { isNew: true, game: { id: crypto.randomUUID(), name: '', tagline: '', headline: '', description: '', min_players: 1, max_players: 4, min_minutes: 30, max_minutes: 60, min_age: 10, theme_color: THEME_COLORS[0], sleeves: null, sleeves_verified: false } };
    // Only the editor and the highlighted row change: the list and the page
    // stay where they are.
    document.querySelector('.notice')?.remove();
    const pane = document.getElementById('editor');
    pane.replaceChildren(editor());
    pane.scrollTop = 0;
    const list = document.getElementById('list');
    const listY = list.scrollTop;
    renderList();
    list.scrollTop = listY;
    // Stacked on a narrow screen, the editor is below the list: bring it up.
    if (window.matchMedia('(max-width: 800px)').matches) pane.scrollIntoView({ block: 'start' });
  }

  // ----------------------------------------------------------------- editor
  function editor() {
    const { game, isNew } = S.editing;
    const f = {}; // field elements by column
    const field = (col, label, opts = {}) => {
      const el = opts.area
        ? h('textarea', { rows: opts.rows ?? 4, value: game[col] ?? '' })
        : h('input', { type: opts.type ?? 'text', value: game[col] ?? '', list: opts.list, min: opts.type === 'number' ? 0 : null });
      f[col] = el;
      return h('label', { class: opts.wide ? 'wide' : '' }, label, el);
    };

    const baseNames = S.games.filter((g) => !g.base_game_id && g.id !== game.id);
    const datalist = h('datalist', { id: 'bases' }, baseNames.map((g) => h('option', { value: g.name })));
    const baseInput = h('input', { type: 'text', list: 'bases', value: game.base_game_id ? byId(game.base_game_id)?.name ?? '' : '', placeholder: 'None: this is a base game' });

    const color = h('input', { type: 'text', value: game.theme_color ?? '', maxlength: 7 });
    const swatches = THEME_COLORS.map((c) => {
      const b = h('button', { type: 'button', class: 'swatch', title: c, 'aria-label': `Use ${c}`, onclick: () => { color.value = c; } });
      b.style.background = c; // set through the page, which the content rules allow
      return b;
    });

    let sleeves = (game.sleeves ?? []).map((s) => ({ ...s }));
    const sleeveBox = h('div', { class: 'sleeves' });
    const verified = h('input', { type: 'checkbox' });
    verified.checked = !!game.sleeves_verified;
    const drawSleeves = () => sleeveBox.replaceChildren(...sleeves.map((s, i) => {
      const name = h('select', { onchange: (e) => { s.name = e.target.value || null; } },
        h('option', { value: '' }, 'Custom size'), SLEEVE_NAMES.map((n) => h('option', { value: n, selected: s.name === n }, n.replaceAll('_', ' '))));
      return h('div', { class: 'srow' }, name,
        h('input', { placeholder: 'Label (optional)', value: s.label ?? '', oninput: (e) => { s.label = e.target.value; } }),
        h('input', { placeholder: '63.5 x 88 mm', value: s.measure ?? '', oninput: (e) => { s.measure = e.target.value; } }),
        h('input', { type: 'number', min: 1, placeholder: 'Count', value: s.quantity ?? '', oninput: (e) => { s.quantity = e.target.value; } }),
        h('button', { type: 'button', title: 'Remove this size', onclick: () => { sleeves.splice(i, 1); drawSleeves(); } }, '×'));
    }));
    drawSleeves();

    const form = h('form', { onsubmit: (ev) => { ev.preventDefault(); save(); } },
      h('fieldset', {}, h('legend', {}, 'English'),
        field('name', 'Name', { wide: true }), field('tagline', 'Tagline', { wide: true }),
        field('headline', 'Headline', { wide: true }), field('description', 'Description', { area: true, wide: true })),
      h('fieldset', {}, h('legend', {}, 'Português'),
        field('name_pt', 'Nome', { wide: true }), field('tagline_pt', 'Frase', { wide: true }),
        field('headline_pt', 'Título', { wide: true }), field('description_pt', 'Descrição', { area: true, wide: true })),
      h('fieldset', { class: 'grid' }, h('legend', {}, 'Play'),
        field('min_players', 'Min players', { type: 'number' }), field('max_players', 'Max players', { type: 'number' }),
        field('min_minutes', 'Min minutes', { type: 'number' }), field('max_minutes', 'Max minutes', { type: 'number' }),
        field('min_age', 'Min age', { type: 'number' }), field('bgg_id', 'BGG id', { type: 'number' })),
      h('fieldset', {}, h('legend', {}, 'Place in the catalog'),
        h('label', { class: 'wide' }, 'Expansion of', baseInput, datalist),
        h('label', { class: 'wide' }, 'Colour', h('span', { class: 'colour' }, color, swatches))),
      h('fieldset', {}, h('legend', {}, 'Sleeves'), sleeveBox,
        h('button', { type: 'button', onclick: () => { sleeves.push({ name: null, label: '', measure: '', quantity: '' }); drawSleeves(); } }, 'Add a size'),
        h('label', { class: 'check' }, verified, ' Counts checked against the real game')),
      h('div', { class: 'actions' },
        h('button', { class: 'primary', type: 'submit', disabled: S.busy }, isNew ? 'Add game' : 'Save changes'),
        h('button', { type: 'button', onclick: () => { S.editing = null; render(); } }, 'Close'),
        !isNew && h('button', { type: 'button', class: 'danger', onclick: () => remove(game) }, 'Delete game')));

    async function save() {
      const values = { sleeves, sleeves_verified: verified.checked, theme_color: color.value };
      for (const [col, el] of Object.entries(f)) values[col] = el.value;
      let baseId = '';
      if (baseInput.value.trim()) {
        const base = baseNames.find((g) => g.name === baseInput.value.trim());
        if (!base) return say('Expansion of: pick a base game from the list.', 'bad');
        baseId = base.id;
      }
      values.base_game_id = baseId;
      const { errors, row } = buildRow(values);
      if (errors.length) return say(errors.join(' '), 'bad');
      S.busy = true;
      const res = isNew
        ? await client.from('games').insert({ id: game.id, ...row }).select(COLUMNS).single()
        : await client.from('games').update(row).eq('id', game.id).select(COLUMNS).maybeSingle();
      S.busy = false;
      if (res.error) return fail(res.error);
      if (!res.data) return say('Nothing was saved: this account may not edit the catalog.', 'bad');
      if (isNew) S.games.push(res.data); else S.games[S.games.findIndex((g) => g.id === game.id)] = res.data;
      sortGames();
      S.editing = { game: structuredClone(res.data), isNew: false };
      say(`Saved ${res.data.name}.`);
    }

    return h('div', {}, h('h2', {}, isNew ? 'New game' : game.name),
      isNew ? h('p', { class: 'muted' }, 'Save the game first, then add its cover.') : coverPanel(game), form);
  }

  async function remove(game) {
    const typed = window.prompt(`This deletes "${game.name}" from the catalog for everyone, with its shelf entries.\nType its name to confirm.`);
    if (typed == null) return;
    if (typed.trim() !== game.name) return say('The name did not match, so nothing was deleted.', 'bad');
    const { error } = await client.from('games').delete().eq('id', game.id);
    if (error) return fail(error.code === '23503'
      ? new Error('Other games are linked to this one as expansions. Unlink or delete them first.') : error);
    if (game.art_path) await client.storage.from(BUCKET).remove([game.art_path]);
    S.games = S.games.filter((g) => g.id !== game.id);
    S.editing = null;
    say(`Deleted ${game.name}.`);
  }

  // ------------------------------------------------------------------ cover
  function coverPanel(game) {
    const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/gif,image/webp' });
    const source = h('input', { type: 'text', value: 'Own photo', placeholder: 'Where the image is from' });
    const credit = h('input', { type: 'text', placeholder: 'Credit (optional)' });
    const preview = h('img', { class: 'preview', alt: game.art_path ? `Cover of ${game.name}` : '', src: game.art_path ? coverUrl(game.art_path) : null, hidden: !game.art_path });
    file.addEventListener('change', () => {
      const f = file.files[0];
      if (f) { preview.src = URL.createObjectURL(f); preview.hidden = false; }
    });

    async function upload() {
      const f = file.files[0];
      if (!f) return say('Choose an image first.', 'bad');
      if (!source.value.trim()) return say('Say where the image is from.', 'bad');
      if (f.size > MAX_IMAGE_BYTES) return say('The image is over 2 MB. Make it smaller.', 'bad');
      const bytes = new Uint8Array(await f.arrayBuffer());
      const type = imageType(bytes);
      if (!type) return say('That is not a JPEG, PNG, GIF or WebP image.', 'bad');
      const path = await artPath(game.id, bytes, type.ext);
      const up = await client.storage.from(BUCKET).upload(path, bytes, { contentType: type.mime, upsert: false });
      if (up.error && !/exists|duplicate/i.test(up.error.message)) return fail(up.error);
      const { data, error } = await client.rpc('admin_set_game_art', {
        p_game_id: game.id, p_path: path, p_source: source.value.trim(), p_credit: credit.value.trim() || null,
      });
      if (error) return fail(error);
      if (data?.previous_path && data.previous_path !== path) await client.storage.from(BUCKET).remove([data.previous_path]);
      setArt(game.id, path);
      say('Cover saved.');
    }

    async function takeDown() {
      const reason = window.prompt('Why is the cover being taken down? (kept as a record)');
      if (reason == null) return;
      if (!reason.trim()) return say('Give a reason.', 'bad');
      const { data, error } = await client.rpc('admin_remove_game_art', { p_game_id: game.id, p_reason: reason.trim() });
      if (error) return fail(error);
      if (data?.previous_path) await client.storage.from(BUCKET).remove([data.previous_path]);
      setArt(game.id, null);
      say('Cover removed.');
    }

    return h('fieldset', { class: 'cover' }, h('legend', {}, 'Cover'),
      preview, game.art_path ? null : h('p', { class: 'muted' }, 'No cover yet.'),
      h('label', {}, 'Image (JPEG, PNG, GIF or WebP, up to 2 MB)', file),
      h('label', {}, 'Source', source), h('label', {}, 'Credit', credit),
      h('div', { class: 'actions' },
        h('button', { class: 'primary', type: 'button', onclick: upload }, game.art_path ? 'Replace cover' : 'Upload cover'),
        game.art_path && h('button', { type: 'button', class: 'danger', onclick: takeDown }, 'Take cover down')));
  }

  function setArt(id, path) {
    const g = byId(id);
    if (g) g.art_path = path;
    if (S.editing?.game.id === id) S.editing.game.art_path = path;
  }

  boot().catch(fail);
}
