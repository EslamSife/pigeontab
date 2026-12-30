import { check, extensionWorker, idle, launch, ready, setAuto, until, wait } from "./setup.mjs";
const ctx = await launch();
await ctx.route(/^https?:/, (r) => r.fulfill({ contentType: "text/html", body: "<title>t</title>hi" }));
const { sw, id } = await extensionWorker(ctx);
const errors = [];
const openPopup = async () => {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`chrome-extension://${id}/popup.html`); await ready(page);
  return page;
};
const saved = (key) => sw.evaluate(async (key) => (await chrome.storage.sync.get(key))[key], key);
const setSingleGroup = (on) => sw.evaluate((on) => chrome.storage.sync.set({ singleGroup: on }), on);
const workGroups = () => sw.evaluate(async () => (await chrome.tabGroups.query({})).filter((g) => g.title === "Work").map((g) => g.windowId));
const newWindow = (url) => sw.evaluate(async (url) => (await chrome.windows.create({ url })).id, url);
const openTab = (windowId, url) => sw.evaluate(async ([windowId, url]) => (await chrome.tabs.create({ windowId, url })).id, [windowId, url]);
const firstTab = (windowId) => sw.evaluate(async (windowId) => (await chrome.tabs.query({ windowId }))[0].id, windowId);
const tabInfo = (tabId) => sw.evaluate(async (tabId) => {
  const { windowId, groupId, status } = await chrome.tabs.get(tabId);
  return { windowId, groupId, status };
}, tabId);
// Waits for the page to load, then for the auto-group job that follows it.
const settled = async (tabId) => {
  await until(async () => (await tabInfo(tabId)).status === "complete");
  await wait(700);
  return tabInfo(tabId);
};

const p = await openPopup();
await setAuto(p, true);

// 1 Off by default: every window gets its own group, as before.
check("1 the option is off by default", !(await saved("singleGroup")));
const first = await newWindow("https://github.com/a");
await settled(await firstTab(first));
const second = await newWindow("https://github.com/b");
await settled(await firstTab(second));
check("1 off: each window has its own Work group", (await workGroups()).length === 2, JSON.stringify(await workGroups()));
await sw.evaluate((id) => chrome.windows.remove(id), second);

// 2 On: a page in another window makes no second group, and stays in its window with no group.
await setSingleGroup(true);
const third = await newWindow("https://github.com/c");
const loose = await firstTab(third);
const after = await settled(loose);
check("2 on: no second Work group", JSON.stringify(await workGroups()) === JSON.stringify([first]), JSON.stringify(await workGroups()));
check("2 on: the tab stays in its window with no group", after.windowId === third && after.groupId === -1, JSON.stringify(after));

// 3 On: the group in the same window is still used.
const joined = await settled(await openTab(first, "https://gitlab.com/d"));
check("3 on: a page joins the group in its own window", joined.windowId === first && joined.groupId !== -1, JSON.stringify(joined));

// 4 On: a group that is not open anywhere is still made.
const learning = await settled(await openTab(third, "https://stackoverflow.com/e"));
check("4 on: a group that is open nowhere is made", learning.groupId !== -1, JSON.stringify(learning));

// 5 Organize now is a direct request, so it still groups the tabs of its own window.
await p.evaluate((windowId) => chrome.runtime.sendMessage({ action: "organize", windowId }), third);
check("5 Organize now still makes the group", (await tabInfo(loose)).groupId !== -1 && (await workGroups()).length === 2, JSON.stringify(await workGroups()));

// 6 The box in the popup shows and saves the option.
await setSingleGroup(false);
const popup = await openPopup();
const hasBox = await popup.$("#single-group") !== null;
check("6 the popup has the box", hasBox);
if (hasBox) {
  check("6 the box shows off", !(await popup.isChecked("#single-group")));
  await popup.evaluate(() => document.getElementById("single-group").click());
  check("6 the box saves on", await until(async () => (await saved("singleGroup")) === true));
  await popup.reload(); await ready(popup); await idle(popup);
  check("6 the box shows on after opening again", await popup.isChecked("#single-group"));
}

check("no page errors", errors.length === 0, errors.join(" | "));
await ctx.close();
