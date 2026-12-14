{ const call = connector.call, json = t => { try { const x = typeof t === "string" ? JSON.parse(t) : t; return typeof x === "object" ? x : null; } catch {} }, inner = d => (d && Object.keys(d).join() === "result" ? json(d.result) : null); connector.call = async (tool, input) => { const r = await call(tool, input), d = inner(r.data) ?? json(r.text) ?? (r.text[0] === "{" ? json("[" + r.text.replace(/\}\s*\n\{/g, "},{") + "]") : null) ?? r.data; return { text: r.text, data: d?.result === null && Object.keys(d).length === 1 ? null : inner(d) ?? d }; }; }

const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o }), pill = (label, color, { icon, font = 15, ...o }) => HStack({ spacing: 6, clip: "capsule", ...o }, icon ? Icon(icon, { font: 17, weight: "semibold", color }) : null, t(label, font, "semibold", { color, padding: { trailing: icon ? 4 : 0 } }));
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    main: (label, action, args, o = {}) => Button({ action, args }, pill(label, ground, { height: 40, padding: { horizontal: 16 }, background: ink, ...o })),
    quiet: (label, action, args, o = {}) => Button({ action, args }, pill(label, ink, { height: 32, padding: { horizontal: 12 }, border: { color: { color: ink, opacity: 0.2 }, width: 1 }, ...o })),
    round: (icon, label, action, args, o = {}) => Button({ action, args }, Icon(icon, { label, font: 17, color: gray, width: 32, height: 32, ...o })),
    tile: (name, o = {}) => Icon(name, { font: 20, color: accent, width: 36, height: 36, background: well, cornerRadius: 12, ...o }),
    hero: (label, value, font = 34, o = {}) => VStack({ align: "leading", spacing: 2 }, t(label, 15, "regular", { color: gray }), t(value, font, "bold", { contentTransition: "numericText", accentable: true, ...o })),
    pair: (title, line, font = 15, o = {}) => VStack({ align: "leading", spacing: font > 13 ? 6 : 4, maxWidth: "infinity", frameAlign: "leading" }, t(title, font, "semibold", o), line ? t(line, font, "regular", { color: gray, ...o }) : null),
    chip: (value, font = 15, o = {}) => t(value, font, "bold", { color: ground, background: accent, cornerRadius: 10, height: 36, padding: { horizontal: 8 }, ...o }),
    box: (o, ...kids) => VStack({ align: "leading", spacing: 6, padding: 12, background: well, cornerRadius: 16, ...o }, kids),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };
const DAY = 86400000;
const dayAt = (year, month, day) => Date.UTC(year, month - 1, day) / DAY;
const FORMATS = new Map(), formatOf = (locale, options) => { const key = locale + JSON.stringify(options); if (!FORMATS.has(key)) FORMATS.set(key, new Intl.DateTimeFormat(locale, options)); return FORMATS.get(key); };
const dayOf = (when, zone) => {
  if (typeof when === "string" && /^\d{4}-\d{2}-\d{2}([T ][\d:.]+)?$/.test(when)) return dayAt(+when.slice(0, 4), +when.slice(5, 7), +when.slice(8, 10));
  if (typeof when === "number" && Math.abs(when) < 1e7) return when;
  const date = new Date(typeof when === "number" && when >= 1e9 && when < 4e9 ? when * 1000 : when ?? NaN), p = {};
  if (isNaN(date)) return NaN;
  for (const { type, value } of formatOf("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date)) p[type] = +value;
  return dayAt(p.year, p.month, p.day);
};
const sayDay = (day, locale, options = { weekday: "short", month: "short", day: "numeric" }) => formatOf(locale, { ...options, timeZone: "UTC" }).format(new Date(day * DAY));
const count = (n, one, many = one + "s") => n + " " + (+n === 1 ? one : many);

const S = system({ ground: { light: "#075D42", dark: "#0A4733" }, well: { light: "#054A34", dark: "#073627" }, ink: { light: "#FFFFFF", dark: "#FFFFFF" }, gray: { light: "#FFFFFFB3", dark: "#FFFFFFB3" }, accent: { light: "#CBF76A", dark: "#CBF76A" }, muted: { light: "#FFFFFFB0", dark: "#FFFFFF94" } });
const { gray, accent, well, t, second, hero, round, main, quiet, root } = S;
const PROJECT = "ltwzmjqrlvqbndmipufm", HQ = "https://baydon-create.github.io/muhra/hq.html#task=";
const QUERY = "select t.id, t.title, t.status, t.deadline, (select string_agg(split_part(m.name,' ',1), ', ') from team_members m where t.assigned_to ? m.id) as who, count(*) over() as total from tasks t where t.status <> 'Done' order by t.pinned desc nulls last, t.deadline asc nulls last, t.created_at desc limit 30";
const EVERY = 30, LATE = (EVERY * 2) * 60000, LEFT = { maxWidth: "infinity", frameAlign: "leading" }, P = { privacy: true };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const str = v => (typeof v === "string" ? v.trim() : "");

const read = async (ctx, tool, input) => { const s = ctx.state; if (s.byTap && !ctx.isTap) return null; if (s.tapUntil > ctx.now) input = s.tapInput; try { const r = await connector.call(tool, input); s.tapUntil = 0; return s.byTap && !r.text && !r.data ? null : r; } catch (e) { if (e.confirm) { s.tapUntil = ctx.now + 20000; s.tapInput = input; } else if (!e.message.endsWith("only in an action, after a tap")) throw e; s.byTap = true; return null; } };

// The SQL tool wraps its rows in a note: take the JSON list between the tags.
const rowsOf = r => {
  const raw = typeof r.data?.result === "string" ? r.data.result : Array.isArray(r.data) ? r.data : r.text;
  let list = raw;
  if (typeof raw === "string") { const m = raw.match(/<untrusted-data[^>]*>\s*(\[[\s\S]*?\])\s*<\/untrusted-data/); try { list = JSON.parse(m ? m[1] : raw); } catch { list = null; } }
  if (!Array.isArray(list)) throw new Error("execute_sql gave another shape");
  return list.filter(x => x && UUID.test(String(x.id))).map(x => ({ id: String(x.id), name: str(x.title) || "Untitled", status: str(x.status), due: str(x.deadline), who: str(x.who), total: +x.total || 0 }));
};

widget = {
  layout: 2,
  initialState: { tasks: [], total: 0, at: 0, armed: null, byTap: false, tapUntil: 0, tapInput: null },
  refreshMinutes: EVERY,
  async load(ctx) {
    const r = await read(ctx, "execute_sql", { project_id: PROJECT, query: QUERY });
    if (!r) return;
    const all = rowsOf(r), s = ctx.state;
    s.tasks = all.map(({ total, ...x }) => x); s.total = all.length ? Math.max(all[0].total, all.length) : 0; s.at = ctx.now;
  },
  timeline(ctx) { return [ctx.state.armed?.until, ctx.state.tapUntil, new Date(ctx.now).setHours(24, 0, 1), ...[1, 2, 3, 4, 6].map(k => ctx.state.at && ctx.state.at + k * 3600000)].filter(x => x > ctx.now).sort((x, y) => x - y).map(at => ({ at, state: { armed: null } })); },
  actions: {
    async refresh(ctx) { ctx.isTap = true; return widget.load(ctx); },
    async done(ctx, a) { const s = ctx.state;
      if (!UUID.test(String(a?.id)) || !s.tasks.some(x => x.id === a.id)) return;
      try { await connector.call("execute_sql", { project_id: PROJECT, query: "update tasks set status = 'Done' where id = '" + a.id + "' and status <> 'Done'" }); }
      catch (e) { if (!e.confirm) throw e; s.armed = { id: a.id, until: ctx.now + 20000 }; return; }
      s.tasks = s.tasks.filter(x => x.id !== a.id); s.total = Math.max(0, s.total - 1); s.armed = null;
    },
  },
  render(ctx) {
    const f = ctx.family, s = ctx.state, list = s.tasks, small = f === "small", medium = f === "medium", xl = f === "extraLarge", big = !small && !medium;
    const today = dayOf(ctx.now, ctx.timeZone), left = x => dayOf(x.due, ctx.timeZone) - today;
    const late = list.filter(x => left(x) < 0).length, tapping = s.tapUntil > ctx.now;
    const mins = Math.max(0, Math.round((ctx.now - s.at) / 60000));
    const ago = mins < 1 ? "now" : mins < 60 ? mins + "m ago" : mins < 2880 ? Math.round(mins / 60) + "h ago" : Math.round(mins / 1440) + "d ago";
    const showAge = s.at && (s.byTap || ctx.now - s.at > LATE);
    // Refresh sits on the Header's line. "Tap again" covers that line, so the finger lands on it.
    const reload = () => tapping
      ? quiet("Tap again", "refresh", {}, { font: 13, height: 32, maxWidth: "infinity", background: S.ground })
      : round("arrow-clockwise", "Refresh", "refresh", {}, { height: 32, frameAlign: big && list.length ? "topTrailing" : "trailing" });
    if (!list.length) {
      const [word, note, icon] = !s.at ? (ctx.loadError ? ["No tasks now", "muhra HQ", "cloud-slash"] : ["Team tasks", "muhra HQ", "tag"]) : ["All done", "No open tasks", "check-circle"];
      return ZStack({ ...root, align: "topTrailing" },
        VStack({ align: "leading", spacing: 2, ...FULL, frameAlign: "topLeading" }, Icon(icon, { font: 44, style: "duotone", color: accent, fill: well, label: note }), Spacer(), showAge ? second(ago, 13) : null, hero(note, word, small ? 17 : 28)),
        s.byTap && !s.at && !tapping ? quiet("Load", "refresh", {}, { font: 13, width: 96, height: 32 }) : reload());
    }
    const when = x => { const n = left(x); return isNaN(n) ? (small ? "Later" : "No date") : n < 0 ? (small ? "Late" : count(-n, "day") + " late") : !n ? "Today" : small && n < 7 ? sayDay(today + n, ctx.locale, { weekday: "short" }) : n === 1 ? "Tomorrow" : sayDay(today + n, ctx.locale, { month: "short", day: "numeric" }); };
    const who = x => { const p = x.who.split(",").map(str).filter(Boolean); return p.length ? p[0] + (p.length > 1 ? " +" + (p.length - 1) : "") : ""; };
    const due = x => t(when(x), 13, left(x) < 0 ? "semibold" : "regular", { ...P, color: left(x) < 0 ? accent : gray, fixedSize: true });
    const on = x => s.armed?.id === x.id && s.armed.until > ctx.now;
    const key = x => small
      ? Button({ action: "done", args: { id: x.id } }, Icon("check", { label: "Done", font: 17, weight: "semibold", width: 32, height: 32, border: { color: { color: S.ink, opacity: 0.2 }, width: 1 }, cornerRadius: 16 }))
      : quiet(on(x) ? "Tap again" : "Done", "done", { id: x.id }, { width: 84, height: 32, padding: 0, font: 13 });
    const link = (x, kid) => Link(HQ + x.id, kid);
    const two = medium && list.every(x => x.name.length < 30);
    const top = 48, n = small ? 1 : medium ? (two ? 2 : 1) : xl ? 7 : 4;
    const h = Math.floor((ctx.height - 40 - 32 - (big ? top + 12 : 0)) / n);
    const lines = small ? 3 : two ? 1 : 2;
    const meta = x => HStack({ spacing: 4, ...LEFT }, due(x), who(x) ? second("· " + who(x), 13, { ...P, ...LEFT }) : null);
    const row = x => small
      ? VStack({ align: "leading", spacing: 4, height: h, ...LEFT },
          t(x.name, 13, "semibold", { ...P, lineLimit: lines, ...LEFT }), Spacer({ minLength: 0 }),
          on(x) ? quiet("Tap again", "done", { id: x.id }, { font: 13, height: 32, maxWidth: "infinity" }) : HStack({ spacing: 4, height: 32, ...LEFT }, VStack({ align: "leading", ...LEFT }, due(x)), key(x)))
      : HStack({ spacing: 12, height: h, align: "bottom", ...LEFT },
          link(x, VStack({ align: "leading", spacing: big ? 2 : 4, ...FULL, frameAlign: "topLeading", padding: { top: big ? 2 : 0 } }, t(x.name, 13, "semibold", { ...P, lineLimit: lines, ...LEFT }), Spacer({ minLength: 0 }), meta(x))),
          key(x));
    const total = s.total > list.length ? s.total + "+" : String(list.length);
    const headText = small
      ? HStack({ spacing: 4, ...LEFT }, t(total, 17, "bold", { color: accent, accentable: true, contentTransition: "numericText" }), showAge ? second(ago.replace(" ago", ""), 13) : null)
      : HStack({ spacing: 4, ...LEFT }, t(big ? "Next up" : count(total, "open task"), 15, "semibold", { contentTransition: "numericText" }), showAge ? second("· " + ago, 13) : null);
    const items = List({ id: "tasks", spacing: 0 }, Header({ height: 32, padding: { trailing: big ? 0 : 36 } }, headText), list.map(row));
    if (!big) return ZStack({ ...root, align: "topTrailing" }, items, reload());
    // The hang tag holds the count of open tasks.
    const tag = ZStack({ align: "leading", width: 120, height: top },
      RoundedRectangle({ radius: 14, fill: accent }),
      HStack({ spacing: 10, padding: { leading: 14 } }, Circle({ fill: S.ground, width: 10, height: 10 }), Text(total, { font: 34, weight: "bold", color: "#0A3D2B", accentable: true, contentTransition: "numericText", lineLimit: 1 })));
    const head = HStack({ spacing: 16, height: top, ...LEFT }, tag,
      VStack({ align: "leading", spacing: 8, ...LEFT }, t("Open tasks", 17, "semibold"), second(late ? count(late, "task") + " late" : "None late", 15, { color: late ? accent : gray, weight: late ? "semibold" : "regular" })));
    return ZStack({ ...root, align: "topTrailing" }, VStack({ spacing: 12, ...FULL }, head, items), reload());
  },
};
