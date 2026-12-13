// Isolated browser-script regressions. Run with node --test tests/release/reader-client.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

class Element {
  children = [];
  attributes = {};
  dataset = {};
  listeners = {};
  value = "";
  isConnected = true;
  textContent = "";
  get firstElementChild() { return this.children[0]; }
  addEventListener(event, fn) { this.listeners[event] = fn; }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.append(node); return node; }
  replaceChildren(...nodes) { this.children = nodes; }
  add(node) { this.append(node); }
  focus() {}
}

function browser(...scripts) {
  const storage = new Map();
  const nodes = new Map();
  const controls = [];
  const window = new Element();
  window.dispatchEvent = () => {};
  const document = new Element();
  document.createElement = () => new Element();
  document.createTextNode = text => ({ textContent: text });
  document.querySelector = selector => {
    if (!nodes.has(selector)) nodes.set(selector, new Element());
    return nodes.get(selector);
  };
  document.querySelectorAll = () => controls;
  const tab = createContext({
    window, document, controls, storage, URL, Event, AbortController, Option: Element,
    fetch: async () => { throw new Error("Unexpected network request"); },
    location: { protocol: "https:", hostname: "reader.invalid" },
    BroadcastChannel: class extends Element {
      constructor() { super(); window.channel = this; }
      postMessage() {}
    },
    localStorage: {
      get length() { return storage.size; },
      key: i => [...storage.keys()][i],
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    setTimeout: (fn, ms) => { if (ms !== 15000) queueMicrotask(fn); },
    clearTimeout() {},
  });
  for (const name of scripts) {
    const file = new URL("../../reader/web/" + name + ".js", import.meta.url);
    // Leave the actual network bootstrap to the Playwright release check.
    const js = readFileSync(file, "utf8").replace(/\ninit\(\);\s*$/, "\n");
    runInContext(js, tab, { filename: name + ".js" });
  }
  return tab;
}

const turn = () => new Promise(resolve => setImmediate(resolve));
const response = (value, status = 200) => ({
  ok: status === 200, status,
  json: async () => value,
  text: async () => typeof value === "string" ? value : JSON.stringify(value),
});

for (const initiallySaved of [false, true]) {
  test("a delayed bookmark snapshot cannot undo " + (initiallySaved ? "removal" : "save"), async () => {
    const tab = browser("reading-saves");
    const item = { id: "s000000000001", title: "Sample", kind: "story" };
    const peer = { ...item, id: "s000000000002" };
    const saves = tab.window.OpenbandSaves;
    let release, gets = 0, posts = 0;
    tab.fetch = async (_, options) => {
      if (options.method === "POST") {
        posts++;
        assert.equal(JSON.parse(options.body).value, !initiallySaved);
        return response({ saved: !initiallySaved });
      }
      const before = response(initiallySaved ? [item] : []);
      if (++gets === 1) return before;
      if (gets === 2) return new Promise(resolve => { release = () => resolve(before); });
      return response(initiallySaved ? [peer] : [item, peer]);
    };
    await saves.init("hosted");
    const button = saves.button(item);
    const other = saves.button(peer);
    tab.controls.push(button, other);
    const notify = () => tab.window.channel.listeners.message({ data: "reader/saved" });
    notify();
    await turn();
    await button.listeners.click();
    const expected = initiallySaved ? "Save" : "Saved";
    assert.equal(button.textContent, expected);
    notify();
    notify();
    release();
    await turn();
    assert.equal(button.textContent, expected);
    assert.equal(other.textContent, "Saved");
    assert.equal(gets, 3);
    assert.equal(posts, 1);
  });
}

const rows = ["first", "second"].map(name => ({
  title: name + " publisher report", url: "https://" + name + ".invalid/wire/shared-slug-2026",
  domain: name + ".invalid",
}));

function searchTab() {
  const tab = browser("story-text", "app");
  runInContext("show = () => {}; globalThis.added = Added; setupAddPanel();", tab);
  return tab;
}

test("shared URL tails route to the intended outlet, including saved local searches", async () => {
  const tab = searchTab();
  const articles = tab.toArticles(rows, "sample");
  const second = articles[1];
  assert.notEqual(articles[0].id, second.id);
  assert.equal(tab.toArticles(rows.slice().reverse(), "sample")[0].id, second.id);
  const key = encodeURIComponent(second.id);
  const story = tab.buildStory(articles, "sample");
  const route = tab.readingRoute("#story/" + story.id + "/" + key);
  assert.equal(tab.window.OpenbandStoryText.selectArticle(story, route.article).url, rows[1].url);
  const legacy = second.url.toLowerCase().slice(-16);
  for (const a of articles) a.id = legacy;
  tab.added.add(story);
  const [saved] = tab.added.all();
  assert.notEqual(saved.articles[0].id, saved.articles[1].id);
  runInContext([
    "readerHeader = (kind, title) => { globalThis.opened = { kind, title }; };",
    "window.OpenbandSaves = { button: () => ({}) };",
    "appendCoverage = appendReport = readerReady = getFollowupCatalog = () => {};",
    "window.OpenbandEditorial = { renderFollowup() {} };",
  ].join("\n"), tab);
  await tab.openStory(story.id, false, legacy);
  assert.equal(tab.opened.kind, "compare");
  story.articles = [second];
  tab.added.add(story);
  await tab.openStory(story.id, false, legacy);
  assert.equal(tab.opened.title, second.title);
});

test("Enter during an active search does not issue another request", async () => {
  const tab = searchTab();
  const input = tab.document.querySelector("#addinput");
  const submit = tab.document.querySelector("#addgo");
  let calls = 0, resolve;
  input.value = "sample";
  tab.fetch = async () => { calls++; return new Promise(finish => { resolve = finish; }); };
  const waiting = submit.listeners.click();
  input.listeners.keydown({ key: "Enter" });
  await turn();
  assert.equal(calls, 1);
  resolve(response({ articles: [] }));
  await waiting;
  assert.equal(submit.disabled, false);
  assert.match(tab.document.querySelector("#addstate").textContent, /No coverage/);
});

test("rate limits, malformed responses and service errors never look like zero coverage", async () => {
  const tab = searchTab();
  for (const body of [{ error: "throttled" }, "limit requests"]) {
    let calls = 0;
    tab.fetch = async () => { calls++; return response(body, 429); };
    await assert.rejects(tab.searchNews("sample"), /rate-limiting/);
    assert.equal(calls, 4);
  }
  tab.fetch = async () => response({ articles: [] }, 503);
  await assert.rejects(tab.searchNews("sample"), /503/);
  tab.fetch = async () => response({ articles: "invalid" });
  await assert.rejects(tab.searchNews("sample"), /unreadable/);
});

test("search additions survive blocked storage in this tab with a visible warning", async () => {
  const tab = searchTab();
  const key = "openband.groundish.added.v1";
  const stored = JSON.stringify([{ id: "q1", title: "Previously added" }]);
  tab.storage.set(key, stored);
  const write = tab.localStorage.setItem;
  tab.localStorage.setItem = () => { throw new Error("quota"); };
  tab.fetch = async () => response({ articles: rows });
  tab.document.querySelector("#addinput").value = "sample";
  await tab.document.querySelector("#addgo").listeners.click();
  assert.match(tab.document.querySelector("#addstate").textContent, /tab only/);
  const [recent, previous] = tab.added.all();
  assert.equal(recent.added_by, "sample");
  assert.equal(previous.id, "q1");
  assert.equal(tab.added.remove("q1"), false);
  assert.equal(tab.added.all().length, 1);
  assert.equal(tab.storage.get(key), stored);
  tab.localStorage.setItem = write;
  assert.equal(tab.added.add(recent), true);
  assert.equal(JSON.parse(tab.storage.get(key)).length, 2);
  assert.equal(tab.added.remove("q1"), true);
  assert.equal(JSON.parse(tab.storage.get(key)).length, 1);
});

test("Watch reports only stale, enabled default creators", async () => {
  const tab = browser("watch");
  const root = new Element();
  const channel = { id: "UC" + "x".repeat(22), name: "Sample channel" };
  const feed = { channels: [channel], videos: [], stale_channels: [channel.id] };
  tab.fetch = async () => response(feed);
  const mount = edition => tab.window.OpenbandWatch.mount(root, { hosted: true, edition });
  await mount(1);
  const section = root.firstElementChild;
  const notice = section.children[2];
  const toggles = section.children[1].children[0];
  assert.match(notice.textContent, /Sample channel/);
  toggles.firstElementChild.listeners.click();
  assert.equal(notice.textContent, "");
  toggles.firstElementChild.listeners.click();
  assert.match(notice.textContent, /Sample channel/);
  feed.stale_channels = [];
  await mount(2);
  assert.equal(root.firstElementChild.children[2].textContent, "");
});

test("completion retention preserves recent, unrelated and malformed records", () => {
  const tab = browser("lineup");
  const prefix = "openband.lineup.completed.v1.";
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].join("-");
  const old = prefix + "2000-1-1.abc";
  const keep = [prefix + day + ".xyz", prefix + "2000-2-31.invalid", "bookmark"];
  for (const key of [old, ...keep]) tab.storage.set(key, "1");
  const unread = tab.window.OpenbandLineup.unreadStories;
  assert.equal(unread([{ id: "abc" }], new Date(2000, 0, 1)).length, 0);
  assert.equal(tab.storage.has(old), true);
  assert.equal(unread([{ id: "xyz" }], now).length, 0);
  assert.deepEqual([...tab.storage.keys()], keep);
});

test("Watch rebases toggles before storage events and keeps unsaved edits during peer changes", async () => {
  const [a, b] = [browser("watch"), browser("watch")];
  const key = "openband.watch.creators.v1";
  const channels = ["A", "B", "C"].map(name => ({ id: "UC" + name.repeat(22), name }));
  const saved = () => JSON.parse(a.localStorage.getItem(key)).map(c => c.enabled !== false);
  const notify = tab => tab.window.listeners.storage({ key });
  async function mount(tab) {
    const root = new Element();
    tab.localStorage = { ...a.localStorage };
    tab.fetch = async () => response({ channels, videos: [], stale_channels: [] });
    await tab.window.OpenbandWatch.mount(root, { hosted: true, edition: "day" });
    tab.controls.push(root.firstElementChild);
    const toggles = root.firstElementChild.children[1].children[0];
    tab.toggle = index => toggles.children[index].listeners.click();
    tab.active = () => toggles.children.map(button => button.attributes["aria-pressed"] === "true");
  }
  await mount(a);
  await mount(b);
  a.toggle(0);
  b.toggle(1); // A's notification has not arrived yet.
  assert.deepEqual(saved(), [false, false, true]);
  notify(a);
  assert.deepEqual(a.active(), [false, false, true]);
  // A delayed notification should reread the current list, even for the same creator.
  notify(b);
  b.toggle(0);
  notify(a);
  assert.deepEqual(a.active(), [true, false, true]);
  const persist = a.localStorage.setItem;
  a.localStorage.setItem = () => { throw new Error("quota"); };
  a.toggle(2);
  b.toggle(1);
  notify(a);
  assert.deepEqual(a.active(), [true, true, false]);
  assert.deepEqual(saved(), [true, true, true]);
  a.localStorage.setItem = persist;
  a.toggle(0);
  assert.deepEqual(saved(), [false, true, false]);
  b.controls.length = 0; // Detached views must no longer receive the callback.
  notify(b);
  assert.deepEqual(b.active(), [true, true, true]);
});
