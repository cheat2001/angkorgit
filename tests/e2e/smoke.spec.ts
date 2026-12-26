import { expect, test, type Page } from '@playwright/test';
import { filterFiles } from '../../packages/core/src/git/fileFilter';
import { demoStatus } from '../../apps/desktop/src/core/demo';

test('splash fades into the welcome screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Strength. Simplicity. Craftsmanship.')).toBeVisible();
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
});

test('opens the demo repository and shows the commit graph', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('main', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Working copy')).toBeVisible();
});

test('selecting a commit opens the inspector', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('row').first().click();
  await expect(page.getByRole('complementary', { name: 'Inspector' }).getByLabel('4 modified')).toBeVisible();
});

test('command palette opens with keyboard shortcut', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByPlaceholder('Type a command or branch name…')).toBeVisible();
});

test('commit search finds matches in the full graph and steps through them', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  const search = page.getByPlaceholder('Search commits…');
  await expect(search).toBeVisible({ timeout: 10_000 });
  await search.fill('virtualize');
  await expect(page.getByText(/^1 of \d+$/)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('400 commits')).toBeVisible();
  await expect(page.locator('[data-search-match="active"]')).toHaveText(/virtualize commit rows/);
  await expect(page.locator('[data-search-match]').first()).toBeVisible();
  await search.press('Enter');
  await expect(page.getByText(/^2 of \d+$/)).toBeVisible();
  await page.getByLabel('Previous match').click();
  await expect(page.getByText(/^1 of \d+$/)).toBeVisible();
  await page.getByText('fix(diff): handle renamed files in word diff').first().click();
  await expect(search).toHaveValue('virtualize');
  await expect(page.locator('[data-search-match="active"]')).toHaveCount(0);
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(page.getByText(/^1 of \d+$/)).toBeHidden();
});

test('a search result that lands after a click keeps the clicked commit selected', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-search-delay', '1500'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  const search = page.getByPlaceholder('Search commits…');
  await expect(search).toBeVisible({ timeout: 10_000 });
  await search.fill('virtualiz');
  const pill = page.getByText(/^1 of \d+$/);
  await expect(pill).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-search-match="active"]')).toHaveText(/virtualize commit rows/);
  await search.pressSequentially('e');
  const clicked = page.locator('[role="row"]', { hasText: 'perf(history): lazy-load decorations' }).first();
  await clicked.click();
  await expect(clicked).toHaveAttribute('aria-selected', 'true');
  await expect(pill).toBeHidden();
  await expect(pill).toBeVisible({ timeout: 10_000 });
  await expect(clicked).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-search-match="active"]')).toHaveCount(0);
  await expect(page.locator('[data-search-match]').first()).toBeVisible();
  await page.locator('[data-search-match]').nth(1).click();
  await expect(page.getByText(/^2 of \d+$/)).toBeVisible();
  await search.press('Enter');
  await expect(page.getByText(/^3 of \d+$/)).toBeVisible();
  await expect(page.locator('[data-search-match="active"]')).toHaveText(/virtualize commit rows/);
});

test('side-by-side rows pair edited lines by similarity and leave insertions alone', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByText('CommitGraph.tsx').first().click();
  await page.getByRole('button', { name: 'Side-by-side diff' }).click();
  const rowOf = (pane: 'old' | 'new', text: string) =>
    page.locator(`[data-diff-pane="${pane}"] [data-diff-row]`, { hasText: text }).first().getAttribute('data-diff-row');
  await expect(page.locator('[data-diff-pane="old"]')).toBeVisible();
  expect(await rowOf('new', 'import { ROW_HEIGHT, OVERSCAN }')).toBe(await rowOf('old', "import { ROW_HEIGHT } from './constants';"));
  const rewritten = await rowOf('old', 'const renderRow = (row: Row)');
  expect(await rowOf('new', 'const renderRow = (item: VirtualItem')).toBe(rewritten);
  const comment = await rowOf('new', '/**');
  expect(comment).not.toBe(rewritten);
  await expect(page.locator(`[data-diff-pane="old"] [data-diff-row="${comment}"]`)).toHaveAttribute('data-diff-blank', 'true');
  await page.locator('[data-diff-pane="new"]').getByText('logger.info(userId)').scrollIntoViewIfNeeded();
  expect(await rowOf('new', 'return db.get(userId);')).toBe(await rowOf('old', 'return db.get(id);'));
  const inserted = await rowOf('new', 'logger.info(userId)');
  await expect(page.locator(`[data-diff-pane="old"] [data-diff-row="${inserted}"]`)).toHaveAttribute('data-diff-blank', 'true');
});

test('pull and push offer every remote and follow the branch upstream by default', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Pull options' })).toBeVisible({ timeout: 10_000 });
  await page.evaluate(async () => {
    const [{ ipc }, { useRepo }] = await Promise.all([
      import('/src/core/ipc.ts'),
      import('/src/features/repository/store.ts'),
    ]);
    const tracker = window as unknown as { __remoteCalls: string[] };
    tracker.__remoteCalls = [];
    const remotes = [
      { name: 'gitlab', url: 'git@gitlab.com:demo/angkorgit.git' },
      { name: 'origin', url: 'git@github.com:demo/angkorgit.git' },
    ];
    ipc.remotes = async () => remotes;
    ipc.pull = async (_path, name) => {
      tracker.__remoteCalls.push(`pull:${name}`);
      return { status: 'ok', message: `Pulled ${name}` };
    };
    ipc.push = async (_path, name, _force, _tags, setUpstream) => {
      tracker.__remoteCalls.push(`push:${name}:${setUpstream}`);
      return { status: 'ok', message: `Pushed ${name}` };
    };
    useRepo.setState({ remotes });
  });
  const calls = () => page.evaluate(() => (window as unknown as { __remoteCalls: string[] }).__remoteCalls);
  await page.getByRole('button', { name: /^Pull( \d+)?$/ }).click();
  await expect.poll(calls).toEqual(['pull:origin']);
  await page.getByRole('button', { name: 'Pull options' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'origin' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('menuitemcheckbox', { name: 'gitlab' })).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('menuitemcheckbox', { name: 'gitlab' }).click();
  await expect.poll(calls).toEqual(['pull:origin', 'pull:gitlab']);
  await page.getByRole('button', { name: 'Push options' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'gitlab' }).click();
  await expect.poll(calls).toEqual(['pull:origin', 'pull:gitlab', 'push:gitlab:false']);
  await page.getByRole('button', { name: 'Push options' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'origin' }).click();
  await expect.poll(calls).toEqual(['pull:origin', 'pull:gitlab', 'push:gitlab:false', 'push:origin:true']);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await page.getByPlaceholder(/Type a command/).fill('Pull from gitlab');
  await expect(page.getByRole('option', { name: /Pull from gitlab/ })).toBeVisible();
});

test('the author box finds commits without flattening the graph', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  const author = page.getByPlaceholder('Find author…');
  await expect(author).toBeVisible({ timeout: 10_000 });
  await author.fill('Dara');
  await expect(page.getByText(/^1 of \d+$/)).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-search-match="active"]')).toContainText('Dara Kim');
  await expect(page.getByText('400 commits')).toBeVisible();
  await expect(page.locator('[data-graph-tail]').first()).toBeVisible();
  await page.getByPlaceholder('Search commits…').fill('renamed');
  await expect(page.locator('[data-search-match="active"]')).toContainText('fix(diff): handle renamed files');
  await author.press('Enter');
  await expect(page.getByText(/^2 of \d+$/)).toBeVisible();
});

test('a self-hosted account sends its token over http only after a confirmation', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-self-hosted', '1'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog').first();
  await dialog.getByRole('button', { name: 'Authentication', exact: true }).click();
  const allow = page.getByRole('switch', { name: 'Allow http for demo-dev on gitlab.example.com' });
  await expect(allow).not.toBeChecked();
  await expect(page.getByRole('switch', { name: /Allow http for demo-user/ })).toHaveCount(0);
  await expect(dialog.getByText('Could not check (offline?)')).toBeVisible();

  const confirm = page.getByRole('dialog', { name: 'Send this token over http?' });
  await allow.click();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(allow).not.toBeChecked();

  await allow.click();
  await confirm.getByRole('button', { name: 'Allow http' }).click();
  await expect(allow).toBeChecked();
  await expect(dialog.getByText('Could not check (offline?)')).toBeHidden();

  await allow.click();
  await expect(allow).not.toBeChecked();
  await expect(confirm).toBeHidden();
});

test('an account from an older version keeps using http and says so once', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-self-hosted', 'older'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  const notice = page.getByText('gitlab.example.com still connects over http');
  await expect(notice).toHaveCount(1, { timeout: 10_000 });
  await page.getByRole('button', { name: 'Open settings' }).click();
  const allow = page.getByRole('switch', { name: 'Allow http for demo-dev on gitlab.example.com' });
  await expect(allow).toBeChecked();
  await allow.click();
  await expect(allow).not.toBeChecked();
});

test('connecting an http only GitLab asks before the token leaves', async ({ page }) => {
  const overHttp: Array<string | undefined> = [];
  await page.route('https://gitlab.example.com/**', (route) => route.abort());
  await page.route('http://gitlab.example.com/**', async (route) => {
    const token = await route.request().headerValue('private-token');
    overHttp.push(token ?? undefined);
    await route.fulfill({
      status: token ? 200 : 401,
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      body: JSON.stringify(token ? { username: 'dara' } : { message: '401 Unauthorized' }),
    });
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog').first();
  await dialog.getByRole('button', { name: 'Authentication', exact: true }).click();
  await dialog.getByRole('button', { name: 'Add account' }).click();
  await dialog.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'GitLab (self-hosted)' }).click();
  await dialog.getByPlaceholder('gitlab.example.com').fill('gitlab.example.com');
  await dialog.getByPlaceholder('Paste the token').fill('secret');
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();

  const confirm = page.getByRole('dialog', { name: 'Send this token over http?' });
  await expect(confirm).toBeVisible();
  expect(overHttp).toEqual([undefined]);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog.getByPlaceholder('Paste the token')).toHaveValue('secret');
  expect(overHttp).toEqual([undefined]);

  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await confirm.getByRole('button', { name: 'Allow http' }).click();
  await expect(page.getByText('Connected gitlab.example.com as dara')).toBeVisible();
  expect(overHttp).toEqual([undefined, undefined, 'secret']);
});

test('reconnecting an account opens the token form with the account prefilled', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Authentication', exact: true }).click();
  await expect(dialog.getByText('demo-user', { exact: true })).toBeVisible();
  await expect(dialog.getByPlaceholder('Paste the token')).toBeHidden();
  await dialog.getByRole('button', { name: 'demo-user on github.com actions' }).click();
  await page.getByRole('menuitem', { name: /Reconnect with a new token/ }).click();
  await expect(page.getByRole('menu')).toBeHidden();
  const token = dialog.getByPlaceholder('Paste the token');
  await expect(token).toBeVisible();
  await expect(token).toBeFocused();
  await expect(dialog.getByText('Reconnect demo-user @ github.com')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Reconnect', exact: true })).toBeVisible();
  await expect(dialog.getByText('detected from the token')).toBeHidden();
  await expect
    .poll(() =>
      dialog.locator('input').evaluateAll((els) =>
        els
          .filter((el) => ['demo-user', 'github.com'].includes((el as HTMLInputElement).value))
          .map((el) => (el as HTMLInputElement).disabled),
      ),
    )
    .toEqual([true, true]);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(token).toBeHidden();
  await dialog.getByRole('button', { name: 'Add account' }).click();
  await expect(dialog.getByText('Add account', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
  await expect(dialog.getByPlaceholder('optional')).toBeEnabled();
  await expect(dialog.getByText('detected from the token')).toBeVisible();
});

test('a file history row can open the full commit in the graph', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('CommitGraph.tsx').first().click();
  await page.locator('section[aria-label^="Diff for"]').getByRole('button', { name: 'File history' }).click();
  const history = page.locator('section[aria-label^="History of"]');
  await expect(history).toBeVisible();
  const firstRow = history.getByRole('button', { name: /^Open commit [0-9a-f]+$/ }).first();
  await firstRow.focus();
  const label = await firstRow.getAttribute('aria-label');
  const short = label?.replace('Open commit ', '') ?? '';
  await firstRow.click();
  await expect(history).toBeHidden();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible();
  const inspector = page.getByLabel('Inspector');
  await expect(inspector.getByText('Commit', { exact: true })).toBeVisible();
  await expect(inspector.getByText(new RegExp(`^${short}`)).first()).toBeVisible();
  await expect(page.locator('[role="row"][aria-selected="true"]')).toContainText(short.slice(0, 7));
});

test('conflict resolver picks lines into a clean output', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /drawGraph\.ts/ }).first().click();
  await expect(page.getByText('0 of 1 resolved')).toBeVisible();
  await expect(page.getByTitle(/Unresolved conflict/).first()).toBeVisible();
  await expect(page.getByText('<<<<<<<')).toHaveCount(0);
  await page.getByLabel('Take all lines from side A').click();
  await expect(page.getByText('1 of 1 resolved')).toBeVisible();
  await expect(page.getByText('const palette = useThemePalette();')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Mark resolved' })).toBeEnabled();
});

test('single conflict shows jump nav and per-conflict take-all', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /drawGraph\.ts/ }).first().click();
  await expect(page.getByText('0 of 1 resolved')).toBeVisible();
  await expect(page.getByLabel('Next conflict')).toBeVisible();
  await expect(page.getByText('Conflict 1 of 1')).toBeVisible();
  await page.getByLabel('Take all lines from B for this conflict').click();
  await expect(page.getByText('1 of 1 resolved')).toBeVisible();
  await page.getByLabel('Take all lines from B for this conflict').click();
  await expect(page.getByText('0 of 1 resolved')).toBeVisible();
  await page.getByTitle(/Unresolved conflict/).first().click();
  const editor = page.getByLabel('Hand-edited result for this conflict');
  await expect(editor).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(page.getByText('0 of 1 resolved')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark resolved' })).toBeDisabled();
});

test('conflict result can be hand-edited per block', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /drawGraph\.ts/ }).first().click();
  await expect(page.getByText('0 of 1 resolved')).toBeVisible();
  await page.getByTitle(/Unresolved conflict/).first().click();
  const editor = page.getByLabel('Hand-edited result for this conflict');
  await expect(editor).toBeVisible();
  await editor.fill('const palette = mergedThemePalette();');
  await expect(page.getByText('1 of 1 resolved')).toBeVisible();
  await page.getByText('Result', { exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(page.getByText('const palette = mergedThemePalette();')).toBeVisible();
  await expect(page.getByText('1 edited by hand')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark resolved' })).toBeEnabled();
  await page.getByText('const palette = mergedThemePalette();').click();
  await expect(editor).toBeVisible();
  await editor.fill('scrapped');
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(page.getByText('const palette = mergedThemePalette();')).toBeVisible();
  await expect(page.getByText('scrapped')).toBeHidden();
  await expect(page.getByText('1 of 1 resolved')).toBeVisible();
});

test('conflict picks land in file order and a half-picked side shows as mixed', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /drawGraph\.ts/ }).first().click();
  await expect(page.getByText('0 of 1 resolved')).toBeVisible();
  await page.getByText('return render(rows, { colors });').first().click();
  await page.getByText('const palette = useThemePalette();').first().click();
  await expect(page.getByText('1 of 1 resolved')).toBeVisible();
  await expect(page.getByText('resolved', { exact: true })).toBeVisible();
  const resultLines = page.locator('[data-line] pre');
  await expect(resultLines).toHaveCount(2);
  await expect(resultLines.nth(0)).toHaveText(/const palette = useThemePalette\(\);/);
  await expect(resultLines.nth(1)).toHaveText(/return render\(rows, \{ colors \}\);/);
  await expect(page.getByLabel('Take all lines from A for this conflict')).toHaveAttribute('aria-checked', 'mixed');
  await expect(page.getByLabel('Take all lines from B for this conflict')).toHaveAttribute('aria-checked', 'mixed');
  await page.getByLabel('Take all lines from A for this conflict').click();
  await expect(page.getByLabel('Take all lines from A for this conflict')).toHaveAttribute('aria-checked', 'true');
  await expect(resultLines).toHaveCount(3);
});

test('the resolver picks with the keyboard and opens the next conflicted file after saving', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /laneColors\.ts/ }).first().click();
  await expect(page.getByText('0 of 3 resolved')).toBeVisible();
  await expect(page.getByText('File 2 of 2')).toBeVisible();
  await page.keyboard.press('a');
  await expect(page.getByText('1 of 3 resolved')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByText('Conflict 2 of 3')).toBeVisible();
  await page.keyboard.press('b');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('b');
  await expect(page.getByText('3 of 3 resolved')).toBeVisible();
  await expect(page.getByText('(section deleted)')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page.getByText('laneColors.ts resolved')).toBeVisible();
  await expect(page.getByText('1 more file to resolve')).toBeVisible();
  await expect(page.getByRole('dialog', { name: /Resolve conflicts in src\/features\/graph\/drawGraph\.ts/ })).toBeVisible();
  await expect(page.getByText('File 1 of 2')).toBeHidden();
});

test('leaving a conflict with picks asks first while a clean resolver closes on Escape', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const open = () => page.getByRole('button', { name: /drawGraph\.ts/ }).first().click();
  const resolver = page.getByRole('dialog', { name: /Resolve conflicts/ });
  await open();
  await expect(resolver).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(resolver).toBeHidden();
  await open();
  await page.getByLabel('Take all lines from A for this conflict').click();
  await page.keyboard.press('Escape');
  const confirm = page.getByRole('dialog').filter({ hasText: 'Leave this file unresolved?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText('1 of 1 resolved')).toBeVisible();
  await resolver.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Leave' }).click();
  await expect(resolver).toBeHidden();
});

test('right-clicking a branch tip offers to push that branch', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('row').nth(0).click({ button: 'right' });
  const pushItem = page.getByRole('menuitem', { name: /^Push main/ });
  await expect(pushItem).toBeVisible();
  await expect(pushItem).toContainText('↑2');
  await page.keyboard.press('Escape');
  await page.getByRole('row').nth(3).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /Cherry-pick onto current branch/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Push/ })).toHaveCount(0);
});

test('interactive rebase dialog opens from the commit context menu', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('row').nth(3).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Interactively rebase onto here/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Interactive rebase')).toBeVisible();
  await expect(dialog.getByRole('listitem').first()).toBeVisible();
  await expect(dialog.getByRole('combobox').first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('cherry-pick opens a dialog with the source reference option', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('row').nth(3).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Cherry-pick onto current branch/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Cherry-pick commit')).toBeVisible();
  await expect(dialog.getByRole('checkbox')).toBeChecked();
  await expect(dialog.getByText(/cherry picked from commit/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Cherry-pick', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('Cherry-picked (demo)')).toBeVisible();
});

test('multi-select cherry-pick lists every commit in the dialog', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('row').nth(1).click();
  await page.getByRole('row').nth(2).click({ modifiers: ['ControlOrMeta'] });
  await page.getByRole('row').nth(2).click({ button: 'right' });
  await page
    .getByRole('menuitem', { name: /Cherry-pick 2 commits onto current branch/ })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Cherry-pick 2 commits' })).toBeVisible();
  await expect(dialog.getByText(/oldest first/)).toBeVisible();
  await expect(dialog.locator('.font-mono')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Cherry-pick 2 commits' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('Cherry-picked 2 commits (demo)')).toBeVisible();
});

test('multi-select offers squash and pre-fills the rebase plan', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('row').nth(1).click();
  await page.getByRole('row').nth(2).click({ modifiers: ['ControlOrMeta'] });
  await page.getByRole('row').nth(2).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Drop 2 commits' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Squash 2 commits' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('listitem').first()).toBeVisible();
  await expect(dialog.getByRole('combobox').filter({ hasText: 'squash' })).toHaveCount(1);
  await expect(dialog.getByPlaceholder('Combined message (optional)')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('clicking a file opens the diff already at its first change, with no scroll animation', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const trace = page.evaluate(async () => {
    const samples: number[] = [];
    const started = performance.now();
    while (performance.now() - started < 1_000) {
      const el = document.querySelector('section[aria-label^="Diff for"] div.overflow-y-auto');
      if (el) samples.push(el.scrollTop);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return samples;
  });
  await page.getByText('palette-seed.sql').first().click();
  await expect(page.getByText('temple gold').first()).toBeVisible();
  const samples = await trace;
  const settled = samples[samples.length - 1];
  expect(settled).toBeGreaterThan(1_000);
  const climbing = samples.filter((top) => top > 0 && top < settled * 0.9);
  expect(climbing).toHaveLength(0);
});

test('long paths stay inside confirmation dialogs', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const longPath =
    'src/features/repository/components/working-copy/deeply/nested/WorkingCopyFileListItemContainerFactory.tsx';

  const measure = () =>
    page.getByRole('dialog').evaluate((box) => {
      const outer = box.getBoundingClientRect();
      return [...box.querySelectorAll('h2, p')].map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          text: (el.textContent ?? '').slice(0, 40),
          clipped: el.scrollWidth - el.clientWidth,
          spillsRight: Math.round(rect.right - outer.right),
        };
      });
    });

  const expectContained = async () => {
    const parts = await measure();
    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts) {
      expect(part.clipped, `clipped: ${part.text}`).toBeLessThanOrEqual(1);
      expect(part.spillsRight, `spills: ${part.text}`).toBeLessThanOrEqual(0);
    }
  };

  const discard = page.getByRole('button', { name: `Discard ${longPath}` });
  await discard.scrollIntoViewIfNeeded();
  await discard.click({ force: true });
  await expect(page.getByRole('dialog').getByText('Discard changes?')).toBeVisible();
  await expect(page.getByRole('dialog').getByText(longPath)).toBeVisible();
  await expectContained();
  await page.getByRole('button', { name: 'Cancel' }).click();

  await page
    .getByText('WorkingCopyFileListItemContainerFactory.tsx')
    .first()
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Delete file/ }).click();
  await expect(page.getByRole('dialog').getByText('Delete file?')).toBeVisible();
  await expect(page.getByRole('dialog').getByText(longPath)).toBeVisible();
  await expectContained();
});

test('branch names line up whether or not the branch is checked out', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.locator('aside button[title="feature"]').click();

  const layout = await page.evaluate(() => {
    const leftOf = (el: Element | null) =>
      el ? Math.round((el as HTMLElement).getBoundingClientRect().left) : -1;
    const branch = (name: string) => {
      const row = [...document.querySelectorAll('aside div[title*="drag onto another branch"]')].find(
        (el) => (el.getAttribute('title') ?? '').startsWith(`${name} —`),
      );
      return {
        left: leftOf(row?.querySelector('button span.truncate') ?? null),
        tick: !!row?.querySelector('svg.lucide-check'),
      };
    };
    return {
      head: branch('main'),
      plain: branch('develop'),
      nested: branch('feature/diff-viewer'),
      folder: leftOf(document.querySelector('aside button[title="feature"] span.truncate')),
    };
  });

  expect(layout.head.tick).toBe(true);
  expect(layout.plain.tick).toBe(false);
  expect(layout.head.left).toBe(layout.plain.left);
  expect(layout.folder).toBe(layout.plain.left);
  expect(layout.nested.left).toBe(layout.plain.left + 14);
});

test('hovering a working copy file reveals its full path', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const longPath =
    'src/features/repository/components/working-copy/deeply/nested/WorkingCopyFileListItemContainerFactory.tsx';
  await page.getByText('WorkingCopyFileListItemContainerFactory.tsx').first().hover();
  await expect(page.getByRole('tooltip').filter({ hasText: longPath })).toBeVisible();
});

test('avatars stay visible after opening and closing a diff', async ({ page }) => {
  const pixel = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  await page.route('**://www.gravatar.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: pixel }),
  );

  const visibleAvatars = () =>
    page.evaluate(
      () =>
        [...document.querySelectorAll('img[src*="gravatar"]')].filter(
          (img) => getComputedStyle(img).opacity === '1',
        ).length,
    );

  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect.poll(visibleAvatars, { timeout: 10_000 }).toBeGreaterThan(0);

  await page.getByText('palette-seed.sql').first().click();
  await expect(page.getByRole('button', { name: 'Close diff' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible();
  await expect.poll(visibleAvatars, { timeout: 10_000 }).toBeGreaterThan(0);
});

test('text selection in a diff survives the right-click copy menu', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByText('palette-seed.sql').first().click();
  await page.waitForSelector('[data-diff-layer]', { timeout: 10_000 });

  const selectRows = () =>
    page.evaluate(() => {
      const visible = [...document.querySelectorAll<HTMLElement>('[data-diff-layer] [data-diff-row]')].filter((el) => {
        const { x, y, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x + 60, y + height / 2)) && (el.textContent ?? '').trim();
      });
      const texts = (el: HTMLElement) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const found: Text[] = [];
        while (walker.nextNode()) found.push(walker.currentNode as Text);
        return found;
      };
      const start = texts(visible[2])[0];
      const end = texts(visible[5]).at(-1)!;
      window.getSelection()?.setBaseAndExtent(start, 0, end, end.length);
      return visible[3].dataset.diffRow;
    });
  const selectionLength = () =>
    page.evaluate(() => window.getSelection()?.toString().trim().length ?? 0);

  const row = page.locator(`[data-diff-layer] [data-diff-row="${await selectRows()}"]`);
  await row.click({ button: 'right', position: { x: 60, y: 8 } });
  const copyLine = page.getByRole('menuitem', { name: 'Copy line' });
  await expect(copyLine).toBeVisible();
  await expect.poll(selectionLength).toBeGreaterThan(0);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await expect.poll(selectionLength).toBeGreaterThan(0);
  await copyLine.click();
  await expect(copyLine).not.toBeVisible();
  await expect.poll(selectionLength).toBeGreaterThan(0);

  await row.click({ button: 'right', position: { x: 60, y: 8 } });
  await expect(copyLine).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(copyLine).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Close diff' })).toBeVisible();
  await expect.poll(selectionLength).toBeGreaterThan(0);
});

test('commit actions stay inside a narrow working copy panel', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 800 });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const inspector = page.locator('aside[aria-label="Inspector"]');
  const panel = await inspector.boundingBox();
  expect(panel).not.toBeNull();

  for (const name of ['Review', /Commit \d+ files?/] as const) {
    const button = inspector.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width, `${String(name)} spills right`).toBeLessThanOrEqual(
      panel!.x + panel!.width + 1,
    );
    expect(box!.x, `${String(name)} spills left`).toBeGreaterThanOrEqual(panel!.x - 1);
  }
});

test('opening a diff hides the sidebar and toggling it back returns to the graph', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const sidebar = page.getByRole('complementary', { name: 'Branches and refs' });
  const diff = page.locator('section[aria-label^="Diff for"]');
  const toggle = page.getByRole('button', { name: /sidebar$/ });

  await expect(sidebar).toBeVisible();
  await page.getByText('palette-seed.sql').first().click();
  await expect(diff).toBeVisible();
  await expect(sidebar).toBeHidden();

  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem('angkorgit-ui');
    return raw ? JSON.parse(raw).state.sidebarOpen : null;
  });
  expect(stored).toBe(true);

  await toggle.click();
  await expect(sidebar).toBeVisible();
  await expect(diff).toBeHidden();

  await toggle.click();
  await expect(sidebar).toBeHidden();
  await page.getByText('palette-seed.sql').first().click();
  await expect(diff).toBeVisible();
  await toggle.click();
  await expect(sidebar).toBeVisible();
  await expect(diff).toBeHidden();
});

test('sidebar lists demo pull requests and opens the create dialog', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Pull requests')).toBeVisible();
  await expect(page.getByText(/side-by-side word diff polish/)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();

  await page.getByText('Pull requests').hover();
  await page.getByRole('button', { name: 'Create pull request', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create pull request' })).toBeVisible();
  await expect(page.getByPlaceholder('Title')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Create pull request' })).toBeHidden();

  await page.getByText('Pull requests').hover();
  await page.getByRole('button', { name: 'Create pull request', exact: true }).click();
  await page.getByRole('button', { name: 'Add reviewers' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: /Dara Kim/ })).toBeVisible();
});

test('searching a commit hash jumps to it in the full graph', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  const search = page.getByPlaceholder('Search commits…');
  await expect(search).toBeVisible({ timeout: 10_000 });
  await search.fill('000096aaaaaa');
  await expect(page.getByText('400 commits')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('000096aa').first()).toBeVisible();
  await expect(page.getByText('1 of 1')).toBeVisible();

  await page.getByText('fix(diff): handle renamed files in word diff').first().click();
  await expect(page.getByText('400 commits')).toBeVisible();
});

test('a short hash prefix jumps like a full hash and an unknown hex word reports no matches', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  const search = page.getByPlaceholder('Search commits…');
  await expect(search).toBeVisible({ timeout: 10_000 });

  await search.fill('000096');
  await expect(page.getByText('400 commits')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('000096aa').first()).toBeVisible();

  await search.fill('dedede');
  await expect(page.getByText('No matches')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('400 commits')).toBeVisible();
});

test('searching a hash that does not exist keeps the graph and says so', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  const search = page.getByPlaceholder('Search commits…');
  await expect(search).toBeVisible({ timeout: 10_000 });
  await search.fill('deadbeef123');
  await expect(page.getByText('No matches')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('400 commits')).toBeVisible();
});

test('mod+f focuses the commit search box', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  const search = page.getByPlaceholder('Search commits…');
  await expect(search).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ControlOrMeta+f');
  await expect(search).toBeFocused();
});

test('sidebar lists the demo worktrees and the new worktree dialog opens', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Worktrees', { exact: true })).toBeVisible();
  await expect(page.getByText('angkorgit-feature-diff-viewer')).toBeVisible();
  await expect(page.getByText('folder missing')).toBeVisible();
  await page.getByText('Worktrees', { exact: true }).hover();
  await page.getByRole('button', { name: 'New worktree' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('New worktree')).toBeVisible();
  await expect(dialog.getByPlaceholder('/path/to/new-folder')).toHaveValue(
    '/Users/demo/projects/angkorgit-new',
  );
  await dialog.getByPlaceholder('feature/parallel-task').fill('feature/parallel agents');
  await expect(dialog.getByPlaceholder('/path/to/new-folder')).toHaveValue(
    '/Users/demo/projects/angkorgit-feature-parallel-agents',
  );
});

test('multi-line comments in a diff stay highlighted as comments', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('CommitGraph.tsx').first().click();
  const inner = page
    .locator('section[aria-label^="Diff for"] span.font-mono')
    .filter({ hasText: 'Virtualized rows keep large graphs smooth' })
    .first();
  await expect(inner).toBeVisible();
  const html = await inner.evaluate((el) => el.innerHTML);
  expect(html.startsWith('<span class="hljs-comment">')).toBe(true);
  expect(html).not.toContain('hljs-keyword');
  expect(html).not.toContain('hljs-title');
});

test('collapse all folds every sidebar section and branch folder', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /^feature 1$/ }).click();
  await expect(page.getByText('diff-viewer', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Remotes/ }).click();
  await expect(page.getByRole('button', { name: /^Remotes/ })).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Collapse all sections' }).click();
  for (const name of [/^Branches/, /^Worktrees/, /^Remotes/, /^Tags/, /^Stashes/]) {
    await expect(page.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'false');
  }
  await expect(page.getByText('develop', { exact: true })).toBeHidden();
  await page.getByRole('button', { name: /^Branches/ }).click();
  await expect(page.getByText('develop', { exact: true })).toBeVisible();
  await expect(page.getByText('diff-viewer', { exact: true })).toBeHidden();
});

test('opening a diff keeps the inspector at the same width', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const inspector = page.locator('[data-panel-id="inspector"]');
  const sidebar = page.locator('[data-panel-id="sidebar"]');
  const handle = page.locator('[data-panel-resize-handle-id]').first();
  const grip = await handle.boundingBox();
  if (!grip) throw new Error('no sidebar resize handle');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 300);
  await page.mouse.down();
  await page.mouse.move(grip.x + 80, grip.y + 300, { steps: 8 });
  await page.mouse.up();
  const sidebarBefore = (await sidebar.boundingBox())?.width ?? 0;
  const inspectorBefore = (await inspector.boundingBox())?.width ?? 0;
  expect(sidebarBefore).toBeGreaterThan(200);

  const widthOf = async (locator: typeof sidebar) => (await locator.boundingBox())?.width ?? 0;
  await page.getByText('CommitGraph.tsx').first().click();
  await expect(page.locator('section[aria-label^="Diff for"]')).toBeVisible();
  await expect.poll(() => widthOf(sidebar)).toBeLessThan(2);
  await expect.poll(async () => Math.abs((await widthOf(inspector)) - inspectorBefore)).toBeLessThan(2);

  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible();
  await expect.poll(async () => Math.abs((await widthOf(sidebar)) - sidebarBefore)).toBeLessThan(2);
  await expect.poll(async () => Math.abs((await widthOf(inspector)) - inspectorBefore)).toBeLessThan(2);
});

test('the inspector stops at its minimum width when dragged and comes back after file history', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const inspector = page.locator('[data-panel-id="inspector"]');
  const widthOf = async () => (await inspector.boundingBox())?.width ?? 0;
  const handle = page.locator('[data-panel-resize-handle-id]').nth(1);
  const grip = await handle.boundingBox();
  if (!grip) throw new Error('no inspector resize handle');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 300);
  await page.mouse.down();
  await page.mouse.move(1430, grip.y + 300, { steps: 12 });
  await page.mouse.up();
  const minimum = await widthOf();
  expect(minimum).toBeGreaterThan(200);
  await expect(page.getByLabel('Inspector')).toBeVisible();
  await expect(page.getByText('ipc.ts', { exact: true }).first()).toBeVisible();

  await page.getByText('CommitGraph.tsx').first().click();
  await page.locator('section[aria-label^="Diff for"]').getByRole('button', { name: 'File history' }).click();
  await expect(page.locator('section[aria-label^="History of"]')).toBeVisible();
  await expect.poll(widthOf).toBeLessThan(2);
  await page.getByRole('button', { name: 'Close file history' }).click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible();
  await expect.poll(async () => Math.abs((await widthOf()) - minimum)).toBeLessThan(2);
});

test('dragging the sidebar shut and back open shows its content again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const sidebar = page.locator('[data-panel-id="sidebar"]');
  const filter = page.getByPlaceholder('Filter refs…');
  await expect(filter).toBeVisible();
  const handle = page.locator('[data-panel-resize-handle-id]').first();
  const grip = await handle.boundingBox();
  if (!grip) throw new Error('no sidebar resize handle');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 300);
  await page.mouse.down();
  await page.mouse.move(4, grip.y + 300, { steps: 12 });
  await expect(filter).toBeHidden();
  await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeLessThan(2);
  await page.mouse.move(grip.x + 40, grip.y + 300, { steps: 12 });
  await page.mouse.up();
  await expect(filter).toBeVisible();
  expect((await sidebar.boundingBox())?.width ?? 0).toBeGreaterThan(200);
  await expect(page.getByRole('button', { name: /^Branches/ })).toBeVisible();
});

test('commit box separates a summary line from a smaller description', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const summary = page.getByLabel('Commit summary');
  const description = page.getByLabel('Commit description');
  await summary.click();
  await summary.fill('feat(worktrees): list, create and remove linked worktrees');
  await expect(page.getByTitle('Summary length (50 recommended, 72 max)')).toHaveText('57/72');
  await summary.press('Enter');
  await expect(description).toBeFocused();
  await page.keyboard.type('Explains the why.');
  const [summarySize, descriptionSize] = await Promise.all([
    summary.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
    description.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
  ]);
  expect(summarySize).toBeGreaterThan(descriptionSize);
  await expect(summary).toHaveCSS('font-weight', '500');
  await expect(page.getByRole('button', { name: /^Commit \d+ files?$/ })).toBeEnabled();

  await summary.fill('');
  await expect(page.getByRole('button', { name: /^Commit \d+ files?$/ })).toBeDisabled();
  await page.getByRole('button', { name: /^Commit \d+ files?$/ }).locator('..').hover();
  await expect(page.getByRole('tooltip').getByText('Write a summary to commit')).toBeVisible();
  await description.click();
  await description.fill('');
  await description.press('Backspace');
  await expect(summary).toBeFocused();
});

test('mod+enter with nothing staged asks to stage instead of committing', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-nothing-staged', '1'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const summary = page.getByLabel('Commit summary');
  await summary.fill('fix: nothing staged');
  await expect(page.getByRole('button', { name: 'Commit', exact: true })).toBeDisabled();

  await summary.press('ControlOrMeta+Enter');
  await expect(page.getByText('Stage some changes first')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByText('Committed', { exact: true })).toHaveCount(0);
  await expect(summary).toHaveValue('fix: nothing staged');
});

test('a failing pre-commit hook shows its output and the commit can skip the hooks', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-hooks', 'fail'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const skip = page.getByRole('checkbox', { name: 'Skip hooks' });
  await expect(skip).not.toBeChecked();
  const summary = page.getByLabel('Commit summary');
  const commitButton = page.getByRole('button', { name: /^Commit \d+ files?$/ });
  await summary.fill('fix: lint me');
  await commitButton.click();

  const dialog = page.locator('[data-hook-failed]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('The pre-commit hook failed (exit code 1).');
  await expect(dialog).toContainText('Nothing was committed.');
  const output = dialog.locator('[data-hook-output]');
  await expect(output).toContainText("'unusedLane' is assigned a value but never used");
  expect(await output.textContent()).not.toContain('\u001b');
  await dialog.locator('[data-hook-actions]').getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await expect(summary).toHaveValue('fix: lint me');
  await expect(page.getByText('Committed', { exact: true })).toHaveCount(0);

  await commitButton.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Commit without hooks' }).click();
  await expect(page.getByText('Committed', { exact: true })).toBeVisible();
  await expect(summary).toHaveValue('');

  await summary.fill('fix: skip on purpose');
  await skip.check();
  await commitButton.click();
  await expect(summary).toHaveValue('');
  await expect(skip).not.toBeChecked();
  await expect(dialog).toBeHidden();
});

test('a hook that fails after a tab switch stays with its repository and offers no retry in the other tab', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('angkorgit-demo-hooks', 'fail');
    localStorage.setItem('angkorgit-demo-hooks-delay', '2500');
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('option', { name: 'temple-ui' }).click();
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+1');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');

  const summary = page.getByLabel('Commit summary');
  await summary.fill('fix: started in angkorgit');
  await page.getByRole('button', { name: /^Commit \d+ files?$/ }).click();
  await expect(page.getByRole('button', { name: 'Running hooks…' })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+2');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Running hooks…' })).toHaveCount(0);
  await summary.fill('feat: temple draft');

  await expect(page.getByText('Nothing was committed in angkorgit.', { exact: false })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-hook-failed]')).toHaveCount(0);
  await expect(page.getByText('Committed', { exact: true })).toHaveCount(0);
  await expect(summary).toHaveValue('feat: temple draft');

  await page.keyboard.press('ControlOrMeta+1');
  const dialog = page.locator('[data-hook-failed]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('The pre-commit hook failed (exit code 1).');
  await dialog.locator('[data-hook-actions]').getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(summary).toHaveValue('fix: started in angkorgit');
});

test('a pull that finishes after a tab switch leaves the other tab\'s graph alone', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('option', { name: 'temple-ui' }).click();
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+1');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');

  await page.evaluate(async () => {
    const { ipc } = await import('/src/core/ipc.ts');
    const held = window as unknown as { __pullPaths: string[]; __finishPull?: () => void };
    held.__pullPaths = [];
    ipc.pull = (path) =>
      new Promise((resolve) => {
        held.__pullPaths.push(path);
        held.__finishPull = () => resolve({ status: 'fast_forward', message: 'Fast-forwarded main (held)' });
      });
  });
  await page.getByRole('button', { name: /^Pull( \d+)?$/ }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __pullPaths: string[] }).__pullPaths.length))
    .toBe(1);

  await page.keyboard.press('ControlOrMeta+2');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  const row = page.getByRole('row').filter({ hasText: /\S/ }).nth(3);
  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'true');

  await page.evaluate(() => (window as unknown as { __finishPull: () => void }).__finishPull());
  await expect(page.getByText('Fast-forwarded main (held)')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(row).toHaveAttribute('aria-selected', 'true');
  expect(await page.getByRole('row', { selected: true }).count()).toBe(1);
});

test('a commit hook keeps the commit busy and reports its failure while a graph commit is selected', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('angkorgit-demo-hooks', 'fail');
    localStorage.setItem('angkorgit-demo-hooks-delay', '3000');
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const summary = page.getByLabel('Commit summary');
  await summary.fill('fix: lint me');
  await page.getByRole('button', { name: /^Commit \d+ files?$/ }).click();
  const running = page.getByRole('button', { name: 'Running hooks…' });
  await expect(running).toBeVisible();

  await page.getByText('feat(graph): virtualize commit rows').first().click();
  await expect(summary).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to working copy' }).click();
  await expect(running).toBeVisible();
  await expect(running).toBeDisabled();

  await page.getByText('feat(graph): virtualize commit rows').first().click();
  await expect(summary).toHaveCount(0);
  const dialog = page.locator('[data-hook-failed]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await expect(dialog).toContainText('The pre-commit hook failed (exit code 1).');
  await expect(dialog.locator('[data-hook-output]')).toContainText("'unusedLane' is assigned a value but never used");
  await dialog.locator('[data-hook-actions]').getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Back to working copy' }).click();
  await expect(summary).toHaveValue('fix: lint me');
  await expect(page.getByRole('button', { name: /^Commit \d+ files?$/ })).toBeEnabled();
  await expect(running).toHaveCount(0);
});

test('Commit without hooks never claims to run hooks and keeps text typed while it runs', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('angkorgit-demo-hooks', 'fail');
    localStorage.setItem('angkorgit-demo-hooks-delay', '1500');
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const summary = page.getByLabel('Commit summary');
  const description = page.getByLabel('Commit description');
  const commitButton = page.getByRole('button', { name: /^Commit \d+ files?$/ });
  await summary.fill('fix: lint me');
  await commitButton.click();
  const dialog = page.locator('[data-hook-failed]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await dialog.locator('[data-hook-actions]').getByRole('button', { name: 'Commit without hooks' }).click();

  await expect(commitButton).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Running hooks…' })).toHaveCount(0);
  await description.fill('typed while the commit ran');
  await expect(page.getByText('Committed', { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(summary).toHaveValue('fix: lint me');
  await expect(description).toHaveValue('typed while the commit ran');
});

test('a failing pre-push hook shows its output and the push can skip the hooks', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-hooks', 'fail'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: 'Push options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Push without hooks' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.locator('header').getByRole('button', { name: /^Push\s*\d*$/ }).click();
  const dialog = page.locator('[data-hook-failed="push"]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('A hook stopped the push');
  await expect(dialog).toContainText('The pre-push hook failed (exit code 1).');
  await expect(dialog).toContainText('Nothing was pushed.');
  const output = dialog.locator('[data-hook-output]');
  await expect(output).toContainText('keeps lanes stable across pages');
  expect(await output.textContent()).not.toContain('\u001b');
  await expect(page.getByText('Pushed main to origin (demo)')).toHaveCount(0);

  await dialog.locator('[data-hook-actions]').getByRole('button', { name: 'Push without hooks' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Pushed main to origin (demo)')).toBeVisible();
});

test('Force push after a rejected Push without hooks keeps skipping the hook and pushes the same branch', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('angkorgit-demo-hooks', 'fail');
    localStorage.setItem('angkorgit-demo-push-rejected', '1');
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await page.locator('header').getByRole('button', { name: /^Push\s*\d*$/ }).click();
  const hookDialog = page.locator('[data-hook-failed="push"]');
  await expect(hookDialog).toBeVisible();
  await hookDialog.locator('[data-hook-actions]').getByRole('button', { name: 'Push without hooks' }).click();

  const rejected = page.locator('[data-push-rejected]');
  await expect(rejected).toBeVisible();
  await expect(rejected).toContainText('origin/main');
  await rejected.getByRole('button', { name: /^Force push/ }).click();
  await expect(page.getByText('Pushed main to origin (forced) (demo)')).toBeVisible();
  await expect(hookDialog).toHaveCount(0);
});

test('Pull with rebase after a rejected Push without hooks waits until the pushed branch is checked out again', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('angkorgit-demo-hooks', 'fail');
    localStorage.setItem('angkorgit-demo-hooks-delay', '1500');
    localStorage.setItem('angkorgit-demo-push-rejected', '1');
    localStorage.setItem('angkorgit-demo-checkout', '1');
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await page.locator('header').getByRole('button', { name: /^Push\s*\d*$/ }).click();
  await page.getByTitle('develop — click to filter graph, double-click to checkout').dblclick();
  await expect(page.getByText('Checkout develop done')).toBeVisible();
  const hookDialog = page.locator('[data-hook-failed="push"]');
  await expect(hookDialog).toBeVisible({ timeout: 10_000 });
  await hookDialog.locator('[data-hook-actions]').getByRole('button', { name: 'Push without hooks' }).click();

  const rejected = page.locator('[data-push-rejected]');
  await expect(rejected).toBeVisible();
  await expect(rejected).toContainText('origin/main');
  const pullRebase = rejected.getByRole('button', { name: /^Pull with rebase/ });
  await expect(pullRebase).toBeDisabled();
  await expect(rejected.locator('[data-pull-blocked]')).toHaveText(
    'Check out main first: a pull rebases the checked-out branch.',
  );
  await expect(rejected.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await rejected.getByRole('button', { name: 'Cancel' }).click();
  await expect(rejected).toBeHidden();
  await expect(page.getByText('Pull (rebase) complete')).toHaveCount(0);
  await expect(page.getByText('Already up to date (demo)')).toHaveCount(0);

  await page.getByTitle('main — click to filter graph, double-click to checkout').dblclick();
  await expect(page.getByText('Checkout main done')).toBeVisible();
  await page.getByRole('button', { name: 'Push options' }).click();
  await page.getByRole('menuitem', { name: 'Push without hooks' }).click();
  await expect(rejected).toBeVisible();
  await expect(rejected.locator('[data-pull-blocked]')).toHaveCount(0);
  await expect(pullRebase).toBeEnabled();
  await expect(pullRebase).toBeFocused();
  await pullRebase.click();
  await expect(page.getByText('Already up to date (demo)')).toBeVisible();
});

test('the commit box has no Skip hooks box when the repository has no hooks', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByLabel('Commit summary')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Skip hooks' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Push options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Force push' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Push without hooks' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Pull options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Pull with rebase' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Pull without hooks' })).toHaveCount(0);
});

test('a failing post-checkout hook warns after the checkout and its output opens in a dialog', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('angkorgit-demo-post-hooks', 'fail');
    localStorage.setItem('angkorgit-demo-checkout', '1');
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await page.getByTitle('develop — click to filter graph, double-click to checkout').dblclick();
  await expect(page.getByText('Checkout develop done')).toBeVisible();
  const warning = page.locator('[data-sonner-toast]', { hasText: 'The post-checkout hook failed (exit code 1).' });
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('Nothing was undone in angkorgit.');
  await warning.getByRole('button', { name: 'Show output' }).click();

  const dialog = page.locator('[data-hook-warning="post-checkout"]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'The post-checkout hook failed' })).toBeVisible();
  await expect(dialog).toContainText('Nothing was undone in angkorgit: git ignores the exit code of this hook.');
  const output = dialog.locator('[data-hook-output]');
  await expect(output).toContainText('npm ERR! network request to registry.npmjs.org failed');
  expect(await output.textContent()).not.toContain('\u001b');
  await expect(dialog.locator('[data-hook-actions]').getByRole('button')).toHaveText(['Copy output', 'Close']);
  await dialog.locator('[data-hook-actions]').getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
});

test('an unconfirmed post-hook timeout exposes details without hook output', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.evaluate(async () => {
    const { reportHookWarning } = await import('/src/components/hookWarnings.tsx');
    reportHookWarning({
      repoPath: '/projects/angkorgit',
      hook: 'post-checkout',
      status: null,
      timedOut: true,
      message: 'The post-checkout hook did not finish within 600 seconds. AngKorGit could not confirm that all hook processes exited.',
      output: '',
    });
  });

  const warning = page.locator('[data-sonner-toast]', { hasText: 'The post-checkout hook timed out' });
  await expect(warning).toContainText('AngKorGit could not confirm that all hook processes exited.');
  await expect(warning).not.toContainText('It was stopped.');
  await warning.getByRole('button', { name: 'Show details' }).click();
  const dialog = page.locator('[data-hook-warning="post-checkout"]');
  await expect(dialog).toContainText('AngKorGit could not confirm that all hook processes exited.');
  await expect(dialog.getByText('The hook printed nothing.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Copy output' })).toBeDisabled();
});

test('a running post-checkout is visible and prevents another checkout in the same repository', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('angkorgit-demo-post-hooks', 'pass');
    localStorage.setItem('angkorgit-demo-hooks-delay', '2500');
    localStorage.setItem('angkorgit-demo-checkout', '1');
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await page.getByTitle('develop — click to filter graph, double-click to checkout').dblclick();
  const running = page.getByText('Running post-checkout…', { exact: true });
  await expect(running).toBeVisible();
  const main = page.getByTitle('main — click to filter graph, double-click to checkout');
  await main.dblclick();
  await expect(page.locator('[data-sonner-toast][data-type="info"]', {
    hasText: 'post-checkout is still running in angkorgit',
  })).toBeVisible();
  await page.waitForTimeout(150);
  expect(await page.getByText(/Checkout main failed/).count()).toBe(0);
  await expect(running).toBeVisible();
  await expect(page.getByText('Checkout develop done')).toBeVisible();
  await expect(running).toBeHidden();

  await main.dblclick();
  await expect(running).toBeVisible();
  await expect(page.getByText('Checkout main done')).toBeVisible();
  await expect(running).toBeHidden();
});

test('a hook folder inside the worktree offers the without-hooks pulls before any hook exists', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-hooks-in-worktree', '1'));
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.evaluate(async () => {
    const { useSettings } = await import('/src/features/settings/store.ts');
    const { useRepo } = await import('/src/features/repository/store.ts');
    const paths = useRepo.getState().recents.slice(0, 2).map((r) => r.path);
    useSettings.getState().addRepoGroup('Husky', 0, paths);
  });
  await page.locator('[data-group-header]', { hasText: 'Husky' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Pull all without hooks', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Pull options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Pull without hooks' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Push options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Force push' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Push without hooks' })).toHaveCount(0);
});

test('the Pull menu checks the hooks again each time it opens', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Pull options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Pull with rebase' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Pull without hooks' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.evaluate(() => localStorage.setItem('angkorgit-demo-hooks-in-worktree', '1'));
  await page.getByRole('button', { name: 'Pull options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Pull without hooks' })).toBeVisible();
});

test('Pull without hooks goes through the conflict check first and still skips the hook', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('angkorgit-demo-post-hooks', 'fail');
    localStorage.setItem('angkorgit-demo-pull-preview', 'conflicts');
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.locator('[data-pull-warning="conflicts"]')).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: 'Pull options' }).click();
  await page.getByRole('menuitem', { name: 'Pull without hooks' }).click();
  const check = page.locator('[data-pull-check="conflicts"]');
  await expect(check.getByText('This pull will conflict')).toBeVisible();
  await check.getByRole('button', { name: 'Pull and resolve' }).click();
  await expect(page.getByText('Fast-forwarded main to origin/main (demo)')).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await page.getByText('The post-merge hook failed (exit code 1).').count()).toBe(0);
});

test('a bulk discard that fails for one file says so and does not claim success', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-discard-fails', 'src/data/palette-seed.sql'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await page.getByText('ipc.ts', { exact: true }).first().click();
  await page.getByText('Architecture.md', { exact: true }).first().click({ modifiers: ['Shift'] });
  await page.getByText('palette-seed.sql', { exact: true }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Discard changes in 3 files/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByText('1 of 3 files could not be discarded: src/data/palette-seed.sql')).toBeVisible();
  await expect(page.getByText('Permission denied (os error 13)')).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await page.locator('[data-sonner-toast]', { hasText: 'Discarded 3 changes' }).count()).toBe(0);
});

test('discarding every staged change names the file that failed and does not claim success', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-discard-fails', 'src/old-layout.tsx'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const stagedCount = demoStatus.files.filter((file) => file.staged).length;
  await page.getByRole('button', { name: 'Discard all staged changes' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard all' }).click();
  await expect(
    page.getByText(`1 of ${stagedCount} staged files could not be discarded: src/old-layout.tsx`),
  ).toBeVisible();
  await expect(page.getByText('Permission denied (os error 13)')).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await page.locator('[data-sonner-toast]', { hasText: /^Discarded/ }).count()).toBe(0);
});

test('discarding several files at once runs post-checkout once', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-post-hooks', 'fail'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await page.getByText('ipc.ts', { exact: true }).first().click();
  await page.getByText('Architecture.md', { exact: true }).first().click({ modifiers: ['Shift'] });
  await expect(page.locator('[data-selected-file-row]')).toHaveCount(3);
  await page.getByText('palette-seed.sql', { exact: true }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Discard changes in 3 files/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByText('The post-checkout hook failed (exit code 1).')).toHaveCount(1);
  await page.waitForTimeout(1000);
  await expect(page.getByText('The post-checkout hook failed (exit code 1).')).toHaveCount(1);
});

test('Pull without hooks skips the post-merge hook that a plain pull runs', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-post-hooks', 'fail'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: 'Pull options' }).click();
  await page.getByRole('menuitem', { name: 'Pull without hooks' }).click();
  await expect(page.getByText('Fast-forwarded main to origin/main (demo)')).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await page.getByText('The post-merge hook failed (exit code 1).').count()).toBe(0);

  await page.getByRole('button', { name: /^Pull/ }).first().click();
  await expect(page.getByText('The post-merge hook failed (exit code 1).')).toBeVisible();
});

test('a submodule left at an older commit offers Update submodule instead of Discard', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-submodule-drift', '1'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const row = page.locator('[data-submodule-drift]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('libfoo');
  await expect(row.getByRole('button', { name: 'Discard vendor/libfoo' })).toHaveCount(0);

  await row.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Update submodule to efec64c' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Discard changes…' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await row.hover();
  await row.getByRole('button', { name: 'Update submodule vendor/libfoo' }).click();
  await expect(page.getByText('Checked out efec64c in vendor/libfoo')).toBeVisible();
  await expect(page.locator('[data-submodule-drift]')).toHaveCount(0);
});

test('a file filter that hides the staged files leaves Commit enabled with the full count', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const staged = demoStatus.files.filter((file) => file.staged);
  expect(filterFiles(staged, (file) => file.path, 'ipc.ts')).toHaveLength(0);

  await page.getByLabel('Commit summary').fill('fix: filtered');
  await page.getByRole('button', { name: 'Filter files' }).click();
  await page.getByPlaceholder('Filter changed files…').fill('ipc.ts');
  await expect(page.getByText(/^Staged/).locator('..')).toContainText(`0 of ${staged.length}`);
  await expect(page.getByRole('button', { name: `Commit ${staged.length} files` })).toBeEnabled();
});

test('the commit box grows when its top edge is dragged and resets on double-click', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const description = page.getByLabel('Commit description');
  const before = (await description.boundingBox())?.height ?? 0;
  const handle = page.getByRole('separator', { name: 'Resize commit box' });
  const grip = await handle.boundingBox();
  if (!grip) throw new Error('no resize handle');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y - 120, { steps: 6 });
  await page.mouse.up();
  const after = (await description.boundingBox())?.height ?? 0;
  expect(after - before).toBeGreaterThan(100);
  await handle.dblclick();
  const reset = (await description.boundingBox())?.height ?? 0;
  expect(Math.abs(reset - before)).toBeLessThan(2);
});

test('folder tree view can collapse and expand every folder at once', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Folder tree' }).click();
  await expect(page.getByText('ipc.ts', { exact: true }).first()).toBeVisible();
  const changesHeader = page.locator('div', { has: page.getByText(/^Changes/) }).filter({ has: page.getByRole('button', { name: 'Stage all' }) }).last();
  await changesHeader.getByRole('button', { name: 'Collapse all folders' }).click();
  await expect(page.getByText('ipc.ts', { exact: true })).toBeHidden();
  await changesHeader.getByRole('button', { name: 'Expand all folders' }).click();
  await expect(page.getByText('ipc.ts', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Flat file list' }).click();
  await expect(page.getByRole('button', { name: /all folders$/ })).toHaveCount(0);
});

test('graph ref chips show whole labels and fold the rest behind a count', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const firstRow = page.getByRole('row').filter({ hasText: 'feat(graph): virtualize commit rows' }).first();
  await expect(firstRow.getByText('main', { exact: true })).toBeVisible();
  const chips = firstRow.locator('span.inline-flex');
  const labels = await chips.allInnerTexts();
  expect(labels.some((t) => t.trim() === 'main')).toBe(true);
  expect(labels.some((t) => t.trim() === 'HEAD')).toBe(false);
  for (const chip of await chips.all()) {
    const clipped = await chip.evaluate((el) => {
      const text = el.querySelector('span.truncate') ?? el;
      return text.scrollWidth > text.clientWidth + 1;
    });
    expect(clipped).toBe(false);
  }
  const hash = firstRow.getByTitle('Copy full hash');
  await expect(hash).toHaveText(/^[0-9a-f]{7}$/);
});

test('graph display menu can switch the lane color band off and on', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => page.locator('[data-graph-tail]').count()).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Graph display options' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Lane color band' }).click();
  await expect(page.locator('[data-graph-tail]')).toHaveCount(0);
  await page.getByRole('menuitemcheckbox', { name: 'Lane color band' }).click();
  await expect.poll(() => page.locator('[data-graph-tail]').count()).toBeGreaterThan(5);
});

test('graph display menu hides and restores the hash column', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTitle('Copy full hash').first()).toBeVisible();
  await page.getByRole('button', { name: 'Graph display options' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Hash' }).click();
  await expect(page.getByTitle('Copy full hash')).toHaveCount(0);
  await expect(page.getByRole('menuitemcheckbox', { name: 'Hash' })).toBeVisible();
  await page.getByRole('menuitemcheckbox', { name: 'Hash' }).click();
  await expect(page.getByTitle('Copy full hash').first()).toBeVisible();
});

test('sidebar sections behave as an accordion with collapsed headers pinned', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Collapse all sections' }).click();
  await page.getByRole('button', { name: /^Branches/ }).click();
  const aside = page.getByRole('complementary', { name: 'Branches and refs' });
  const asideBox = await aside.boundingBox();
  const tagsBox = await page.getByRole('button', { name: /^Tags/ }).boundingBox();
  const stashesBox = await page.getByRole('button', { name: /^Stashes/ }).boundingBox();
  if (!asideBox || !tagsBox || !stashesBox) throw new Error('sidebar geometry missing');
  expect(stashesBox.y + stashesBox.height).toBeGreaterThan(asideBox.y + asideBox.height - 90);
  expect(tagsBox.y).toBeLessThan(stashesBox.y);
  const developBox = await page.getByText('develop', { exact: true }).boundingBox();
  if (!developBox) throw new Error('branch row missing');
  expect(developBox.y).toBeLessThan(tagsBox.y);
  await page.getByRole('button', { name: /^Tags/ }).click();
  await expect(aside.getByText('v0.4.0', { exact: true })).toBeVisible();
  const tagsAfter = await page.getByRole('button', { name: /^Tags/ }).boundingBox();
  if (!tagsAfter) throw new Error('tags header missing');
  expect(tagsAfter.y).toBeLessThan(tagsBox.y);
});

test('welcome page flags missing folders and opens a repository from the keyboard', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('folder missing')).toBeVisible();
  await expect(page.getByText('~/work/api-gateway')).toBeVisible();
  const search = page.getByLabel('Search recent repositories');
  await expect(search).toBeFocused();
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
});

test('scanning a folder lists its repositories and adds the picked ones to recents', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.evaluate(() => {
    window.prompt = () => '/Users/demo/projects';
  });
  await page.getByRole('button', { name: 'Scan a folder for repositories' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add repositories from a folder' });
  await expect(dialog.locator('[data-scan-summary]')).toHaveText('Found 4 · 2 already in recents');
  await expect(dialog.getByText('In recents', { exact: true })).toHaveCount(2);
  await expect(dialog.getByLabel('Add angkorgit')).toBeDisabled();
  const add = dialog.getByRole('button', { name: 'Add 2 repositories' });
  await expect(add).toBeEnabled();
  await dialog.getByLabel('Add lane-colors').click();
  await dialog.getByRole('button', { name: 'Add 1 repository' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Added 1 repository')).toBeVisible();
  await expect(page.getByText('~/projects/tools/release-kit')).toBeVisible();
  await expect(page.getByText('lane-colors', { exact: true })).toHaveCount(0);
});

test('tabs close when their folder is gone and same-named repositories show their parent folder', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem(
      'angkorgit-ui',
      JSON.stringify({
        state: {
          repoTabs: ['/Users/demo/work/api-gateway', '/Users/demo/forks/angkorgit', '/Users/demo/projects/temple-ui'],
          worktreeTabs: [],
        },
        version: 0,
      }),
    );
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Closed the api-gateway tab: its folder no longer exists')).toBeVisible();
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveCount(3);
  await expect(page.locator('[data-tab-path="/Users/demo/work/api-gateway"]')).toHaveCount(0);
  await expect(page.locator('[data-tab-path="/Users/demo/forks/angkorgit"] [data-tab-hint]')).toHaveText('forks');
  await expect(page.locator('[data-tab-path="/Users/demo/projects/angkorgit"] [data-tab-hint]')).toHaveText('projects');
  await expect(page.locator('[data-tab-path="/Users/demo/projects/temple-ui"] [data-tab-hint]')).toHaveCount(0);
});

test('mod+p searches recent repositories and opens or switches to their tab, mod+t opens a new tab', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ControlOrMeta+p');
  const switcher = page.locator('[data-repo-switcher]');
  const input = page.getByPlaceholder('Search recent repositories by name or path…');
  await expect(input).toBeVisible();
  await expect(input).toBeFocused();
  await expect(switcher.locator('[data-repo-path]')).toHaveCount(4);
  await input.fill('temple');
  await expect(switcher.locator('[data-repo-path]')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(input).toBeHidden();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveCount(1);
  await expect(page.getByRole('tab', { selected: true })).toContainText('temple-ui');

  await page.keyboard.press('ControlOrMeta+p');
  await expect(switcher.locator('[data-repo-path="/Users/demo/projects/temple-ui"] [data-repo-tab-state]')).toHaveText('Current');
  await input.fill('angkor');
  await page.keyboard.press('Enter');
  await expect(tabs).toHaveCount(2);
  await expect(page.getByRole('tab', { selected: true })).toContainText('angkorgit');

  await page.keyboard.press('ControlOrMeta+p');
  await expect(switcher.locator('[data-repo-path="/Users/demo/projects/temple-ui"] [data-repo-tab-state]')).toHaveText('Open tab');
  await input.fill('temple');
  await page.keyboard.press('Enter');
  await expect(tabs).toHaveCount(2);
  await expect(page.getByRole('tab', { selected: true })).toContainText('temple-ui');

  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByPlaceholder('Type a command or branch name…')).toBeVisible();
  await expect(input).toBeHidden();
  await page.keyboard.press('Escape');

  await page.evaluate(() => {
    window.prompt = () => '/Users/demo/forks/sandbox';
  });
  await page.keyboard.press('ControlOrMeta+t');
  await expect(tabs).toHaveCount(3);
  await expect(page.getByRole('tab', { selected: true })).toContainText('sandbox');
});

test('the all files layout stacks every commit file and follows the file list', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('row').nth(2).click();
  await page.getByLabel('Commit files').getByRole('button', { name: /GraphRow\.tsx/ }).click();
  await page.getByRole('button', { name: 'Show all files' }).click();
  const view = page.locator('[data-all-changes]');
  await expect(view).toBeVisible();
  const sections = view.locator('[data-file-path]');
  await expect(sections).toHaveCount(5);
  await expect(view.locator('[data-file-diff]').first()).toBeVisible();
  const scroller = view.locator('[data-all-changes-scroller]');
  const topOf = async (path: string) => {
    const box = await view.locator(`[data-file-path="${path}"]`).boundingBox();
    const root = await scroller.boundingBox();
    if (!box || !root) throw new Error('geometry missing');
    return box.y - root.y;
  };
  await expect.poll(() => topOf('src/features/graph/GraphRow.tsx')).toBeLessThan(16);
  await expect(view.getByText('2 of 5')).toBeVisible();

  await page.getByLabel('Commit files').getByRole('button', { name: /Architecture\.md/ }).click();
  await expect.poll(() => topOf('docs/Architecture.md')).toBeLessThan(16);
  await expect(view.getByText('4 of 5')).toBeVisible();

  await page.getByRole('button', { name: 'Side-by-side diff' }).click();
  await expect(view.locator('[data-file-diff] div.w-1\\/2').first()).toBeVisible();
  await page.getByRole('button', { name: 'Inline diff' }).click();

  await scroller.evaluate((el) => {
    el.scrollTop = 0;
  });
  await scroller.hover();
  await page.mouse.wheel(0, 1);
  await expect(page.locator('[data-active-file]')).toContainText('CommitGraph.tsx');

  await view.getByRole('button', { name: 'Collapse src/features/graph/store.ts' }).click();
  await expect(view.locator('[data-file-path="src/features/graph/store.ts"]')).toHaveAttribute('data-file-section', 'collapsed');
  await expect(view.locator('[data-file-path="src/features/graph/store.ts"] [data-file-diff]')).toHaveCount(0);
  await view.getByRole('button', { name: 'Collapse all files' }).click();
  await expect(view.locator('[data-file-section="open"]')).toHaveCount(0);
  await view.getByRole('button', { name: 'Expand all files' }).click();
  await expect(view.locator('[data-file-section="collapsed"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Show one file' }).click();
  await expect(view).toBeHidden();
  await expect(page.locator('section[aria-label^="Diff for"]')).toBeVisible();
  await page.reload();
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByRole('row').nth(2).click();
  await page.getByRole('button', { name: /GraphRow\.tsx/ }).first().click();
  await expect(page.locator('section[aria-label^="Diff for"]')).toBeVisible();
  await expect(view).toBeHidden();
});

test('clicking a file in the inspector still jumps to it after scrolling reached it once', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('row').nth(2).click();
  await page.getByLabel('Commit files').getByRole('button', { name: /CommitGraph\.tsx/ }).click();
  await page.getByRole('button', { name: 'Show all files' }).click();
  const view = page.locator('[data-all-changes]');
  const scroller = view.locator('[data-all-changes-scroller]');
  await expect(view.locator('[data-file-diff]').first()).toBeVisible();
  const topOf = async (path: string) => {
    const box = await view.locator(`[data-file-path="${path}"]`).boundingBox();
    const root = await scroller.boundingBox();
    if (!box || !root) throw new Error('geometry missing');
    return box.y - root.y;
  };
  await scroller.hover();
  await page.mouse.wheel(0, 1);
  await scroller.evaluate((el) => {
    const target = el.querySelector('[data-file-path="docs/Architecture.md"]') as HTMLElement;
    el.scrollTop = target.offsetTop;
  });
  await expect(view.getByText('4 of 5')).toBeVisible();
  await page.getByLabel('Commit files').getByRole('button', { name: /GraphRow\.tsx/ }).click();
  await expect.poll(() => topOf('src/features/graph/GraphRow.tsx')).toBeLessThan(16);
  await page.getByLabel('Commit files').getByRole('button', { name: /Architecture\.md/ }).click();
  await expect.poll(() => topOf('docs/Architecture.md')).toBeLessThan(16);
  await expect(view.getByText('4 of 5')).toBeVisible();

  await scroller.click({ position: { x: 20, y: 200 } });
  await page.keyboard.press('ArrowLeft');
  await expect(view).toBeHidden();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible();
});

test('after a click into a file diff, ← closes it and returns to the graph', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('row').nth(2).click();
  await page.getByLabel('Commit files').getByRole('button', { name: /CommitGraph\.tsx/ }).click();
  const diff = page.locator('section[aria-label^="Diff for"]');
  await expect(diff).toBeVisible();
  const scroller = diff.locator('div.overflow-y-auto').first();
  await expect(scroller.locator('[data-diff-row]').first()).toBeVisible();
  await scroller.locator('[data-diff-row]').first().click();
  await expect(page.locator('body')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(diff).toBeHidden();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible();
});

test('a stash file never offers the all files layout, even when it is the remembered one', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('angkorgit-ui', JSON.stringify({ state: { diffLayout: 'all' }, version: 0 }));
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('feat(graph): virtualize commit rows').first()).toBeVisible();
  await page.getByText('WIP on main: experiment with lane colors').first().click();
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector.getByText('This is a stash.', { exact: false })).toBeVisible();
  await inspector.getByText('GraphRow.tsx', { exact: true }).click();
  await expect(page.locator('section[aria-label^="Diff for"]')).toBeVisible();
  await expect(page.locator('[data-all-changes]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show all files' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByRole('row').nth(2).click();
  await expect(inspector.getByText('This is a stash.', { exact: false })).toHaveCount(0);
  await page.getByLabel('Commit files').getByRole('button', { name: /GraphRow\.tsx/ }).click();
  await expect(page.locator('[data-all-changes]')).toBeVisible();
});

test('conflict resolver shows line numbers in both sides and the result', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /drawGraph\.ts/ }).first().click();
  const dialog = page.getByRole('dialog', { name: /Resolve conflicts/ });
  await expect(dialog).toBeVisible();
  const gutters = dialog.locator('span[data-line-no]');
  const values = (await gutters.allInnerTexts()).map((t) => t.trim()).filter(Boolean).map(Number);
  expect(values.length).toBeGreaterThan(6);
  expect(values.filter((n) => n === 1).length).toBeGreaterThanOrEqual(3);
  expect(values.every((n) => Number.isInteger(n) && n > 0)).toBe(true);
});

test('hovering a crowded ref cell stacks every ref in place, folded ones included', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const rowChip = page.getByTitle(/^feature\/diff-viewer · local/).first();
  const row = page.getByRole('row').filter({ has: rowChip }).first();
  await expect(row.getByText('release/0.4', { exact: true })).toHaveCount(0);
  await expect(row.getByRole('button', { name: '1 more ref' })).toHaveText('+1');
  await rowChip.hover();
  const panel = page.locator('[data-more-refs]');
  const first = panel.getByTitle(/^feature\/diff-viewer · local/);
  const second = panel.getByTitle(/^release\/0\.4 · local — double-click to checkout/);
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  const rowBox = await rowChip.boundingBox();
  const firstBox = await first.boundingBox();
  const secondBox = await second.boundingBox();
  if (!rowBox || !firstBox || !secondBox) throw new Error('chip geometry missing');
  expect(Math.abs(firstBox.x - rowBox.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(firstBox.y - rowBox.y)).toBeLessThanOrEqual(2);
  expect(secondBox.x).toBeCloseTo(firstBox.x, 0);
  expect(secondBox.y).toBeGreaterThan(firstBox.y + firstBox.height);
  await second.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Checkout release/0.4' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Reset .* to this/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);
});

test('the checked-out branch is the visible chip and the only one with the tick', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const rows = page.getByRole('row');
  const top = rows.first();
  await expect(top.getByTitle(/^main · local/)).toBeVisible();
  await expect(top.getByText('hotfix/lane-colors', { exact: true })).toHaveCount(0);
  await expect(top.getByRole('button', { name: '1 more ref' })).toHaveText('+1');
  await top.getByTitle(/^main · local/).hover();
  const panel = page.locator('[data-more-refs]');
  const main = panel.getByTitle(/^main · local/);
  const hotfix = panel.getByTitle(/^hotfix\/lane-colors · local/);
  await expect(main).toBeVisible();
  await expect(hotfix).toBeVisible();
  const mainBox = await main.boundingBox();
  const hotfixBox = await hotfix.boundingBox();
  if (!mainBox || !hotfixBox) throw new Error('chip geometry missing');
  expect(hotfixBox.y).toBeGreaterThan(mainBox.y);
  const opacity = (color: string) => Number(color.split(',')[3]?.replace(')', '') ?? '1');
  expect(opacity(await main.evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(1);
  expect(opacity(await hotfix.evaluate((el) => getComputedStyle(el).backgroundColor))).toBeLessThan(1);
  await expect(main.locator('svg.lucide-check')).toHaveCount(1);
  await expect(hotfix.locator('svg.lucide-check')).toHaveCount(0);
});

test('a separated origin chip offers the reset from its right-click menu too', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByTitle(/origin\/main — double-click to reset main to it/).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Reset main to this…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Reset branch to its remote?')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});

test('arrow keys move the working copy diff from file to file', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('ipc.ts', { exact: true }).first().click();
  await expect(page.locator('section[aria-label="Diff for src/core/ipc.ts"]')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('section[aria-label="Diff for src/data/palette-seed.sql"]')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('section[aria-label="Diff for docs/Architecture.md"]')).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('section[aria-label="Diff for src/data/palette-seed.sql"]')).toBeVisible();
});

test('branch menus offer a fast-forward entry next to merge, disabled when the current branch is ahead', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('develop', { exact: true }).click({ button: 'right' });
  const sidebarMenu = page.getByRole('menu');
  await expect(sidebarMenu.getByRole('menuitem', { name: 'Merge into current' })).toBeEnabled();
  const sidebarFf = sidebarMenu.getByRole('menuitem', { name: 'Fast-forward current to this' });
  await expect(sidebarFf).toBeVisible();
  await expect(sidebarFf).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.getByTitle(/^feature\/diff-viewer · local/).first().click({ button: 'right' });
  const graphMenu = page.getByRole('menu');
  await expect(graphMenu.getByRole('menuitem', { name: 'Merge into current branch' })).toBeEnabled();
  const graphFf = graphMenu.getByRole('menuitem', { name: 'Fast-forward current branch to this' });
  await expect(graphFf).toBeVisible();
  await expect(graphFf).toHaveAttribute('aria-disabled', 'true');
});

test('graph branch and tag chips offer the sidebar actions, with the checked-out branch protected', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByTitle(/^feature\/diff-viewer · local/).first().click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'Open in new worktree…' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Create branch here…' })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: 'Rename…' })).toBeEnabled();
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Delete branch feature/diff-viewer done')).toBeVisible();
  await page.getByTitle(/^main · local/).first().click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Delete', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await expect(menu.getByRole('menuitem', { name: 'Merge into current branch' })).toHaveAttribute('aria-disabled', 'true');
  await expect(menu.getByRole('menuitem', { name: 'Checkout main' })).toHaveAttribute('aria-disabled', 'true');
  await expect(menu.getByRole('menuitem', { name: 'Rename…' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.getByTitle('v0.4.0', { exact: true }).first().click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Checkout (detached)' })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: 'Push to remote' })).toBeEnabled();
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Delete tag v0.4.0 done')).toBeVisible();
});

test('graph chips wear their lane colour, lines run as rails and the WIP banner hides the rows under it', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const top = page.getByRole('row').first();
  const head = top.getByTitle(/^main · local/);
  await expect(head).toBeVisible();
  const colours = await top.evaluate((row) => {
    const chip = row.querySelector('[data-lane-chip]') as HTMLElement;
    const connector = row.querySelector('svg line[data-graph-connector]') as SVGLineElement;
    return { chip: getComputedStyle(chip).backgroundColor, lane: getComputedStyle(connector).stroke };
  });
  expect(colours.chip).toBe(colours.lane);
  const curves = await page.locator('[role=row] svg path').evaluateAll((paths) =>
    paths.map((p) => p.getAttribute('d') ?? '').filter((d) => d.includes(' C ')),
  );
  expect(curves).toEqual([]);
  const banner = page.getByRole('button', { name: /uncommitted file change/ });
  const background = await banner.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(background).not.toMatch(/rgba|\/ 0\./);
});

test('a graph with more lanes than its column scrolls sideways under its own scrollbar', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-graph-scrollbar]')).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('angkorgit-demo-busy-graph', '1'));
  await page.reload();
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const bar = page.locator('[data-graph-scrollbar]');
  await expect(bar).toBeVisible();
  const list = page.getByRole('table', { name: 'Commits' });
  const offset = () => list.evaluate((el) => parseFloat(el.getAttribute('data-graph-scroll-x') ?? '0'));
  const node = page.getByRole('row').nth(4).locator('span.rounded-full').first();
  const start = (await node.boundingBox())!.x;
  const listBox = (await list.boundingBox())!;
  await page.mouse.move(listBox.x + 300, listBox.y + 200);
  let previous = 0;
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(10, 0);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
    const now = await offset();
    expect(now).toBeGreaterThan(previous);
    previous = now;
  }
  expect(Math.abs(start - (await node.boundingBox())!.x - previous)).toBeLessThan(1);
  const thumb = page.locator('[data-graph-scrollbar-thumb]');
  const t = (await thumb.boundingBox())!;
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + t.width / 2 + 30, t.y + t.height / 2, { steps: 4 });
  await page.mouse.up();
  expect(await offset()).toBeGreaterThan(previous);
  const b = (await bar.boundingBox())!;
  await page.mouse.click(b.x + 2, b.y + b.height / 2);
  expect(await offset()).toBe(0);
  await page.mouse.move(listBox.x + 500, listBox.y + 300);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await offset()).toBe(0);
});

test('dragging the graph header edge resizes the column, keeps it after a reload and scrolls only what it hides', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-busy-graph', '1'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const edge = async () => (await page.locator('[data-graph-resize]').boundingBox())!.x;
  const drag = async (dx: number) => {
    const h = (await page.locator('[data-graph-resize]').boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + dx, h.y + h.height / 2, { steps: 6 });
    await page.mouse.up();
  };
  const bar = page.locator('[data-graph-scrollbar]');
  await expect(bar).toBeVisible();
  const start = await edge();
  const startBar = (await bar.boundingBox())!.width;
  await drag(-80);
  expect(Math.abs((await edge()) - (start - 80))).toBeLessThan(2);
  expect((await bar.boundingBox())!.width).toBeLessThan(startBar - 70);
  await page.reload();
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(bar).toBeVisible();
  await expect.poll(async () => Math.abs((await edge()) - (start - 80))).toBeLessThan(2);
  await drag(400);
  await expect(bar).toHaveCount(0);
  await page.locator('[data-graph-resize]').dblclick();
  await expect.poll(async () => Math.abs((await edge()) - start)).toBeLessThan(2);
  await expect(bar).toBeVisible();
});

test('Only matches narrows the graph to the matching commits and brings the full graph back on the same commit', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const toggle = page.getByRole('button', { name: 'Show only matching commits' });
  await expect(toggle).toHaveCount(0);
  const search = page.getByPlaceholder('Search commits…');
  await search.fill('merge');
  await expect(page.getByLabel(/^Match 1 of \d+/)).toBeVisible();
  const total = Number((await page.getByLabel(/^Match 1 of \d+/).getAttribute('aria-label'))!.match(/of (\d+)/)![1]);
  const rows = page.locator('[role=table] [role=row]');
  const summaries = () => rows.evaluateAll((all) => all.map((row) => row.textContent ?? ''));
  expect((await summaries()).some((text) => !/merge/i.test(text))).toBe(true);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-matching-count]')).toHaveText(`${total} matching commits`);
  await expect.poll(async () => (await summaries()).every((text) => /merge/i.test(text))).toBe(true);
  await search.press('Enter');
  await search.press('Enter');
  await expect(page.getByLabel(`Match 3 of ${total}`)).toBeVisible();
  const selectedHash = async () => ((await page.locator('[role=row][aria-selected=true]').textContent()) ?? '').match(/[0-9a-f]{7}/)?.[0];
  const picked = (await page.locator('[role=row][aria-selected=true]').textContent())!;
  expect(picked).toMatch(/merge/i);
  const pickedHash = await selectedHash();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('[data-matching-count]')).toHaveCount(0);
  await expect.poll(async () => (await summaries()).some((text) => !/merge/i.test(text))).toBe(true);
  await expect.poll(selectedHash).toBe(pickedHash);
  await expect(page.locator('[role=row][aria-selected=true]')).toHaveText(picked);
  await toggle.click();
  await expect.poll(async () => (await summaries()).every((text) => /merge/i.test(text))).toBe(true);
  await search.press('Escape');
  await expect.poll(async () => (await summaries()).some((text) => !/merge/i.test(text))).toBe(true);
});

test('the remote menu and the palette open the repository page in the browser', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const sidebar = page.getByRole('complementary', { name: 'Branches and refs' });
  const remotesHeader = sidebar.getByRole('button', { name: /^Remotes/ });
  if ((await remotesHeader.getAttribute('aria-expanded')) !== 'true') await remotesHeader.click();
  await sidebar.getByText('origin', { exact: true }).click({ button: 'right' });
  const item = page.getByRole('menuitem', { name: 'Open in browser' });
  await expect(item).toBeVisible();
  await expect(item).not.toHaveAttribute('aria-disabled', 'true');
  const [popup] = await Promise.all([page.context().waitForEvent('page'), item.click()]);
  expect(popup.url()).toBe('https://github.com/demo/angkorgit');
  await popup.close();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByPlaceholder('Type a command or branch name…')).toBeVisible();
  await expect(page.getByText('Open repository in browser', { exact: true })).toBeVisible();
});

test('blame is disabled for a file no commit has seen yet', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const row = page.getByText('Architecture.md', { exact: true }).first();
  await row.click({ button: 'right' });
  const item = page.getByRole('menuitem', { name: /^Blame/ });
  await expect(item).toHaveText(/no commits yet/);
  await expect(item).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await row.click();
  const diff = page.locator('section[aria-label="Diff for docs/Architecture.md"]');
  await expect(diff).toBeVisible();
  await expect(diff.getByRole('button', { name: 'Blame' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByText('ipc.ts', { exact: true }).first().click();
  await expect(page.locator('section[aria-label="Diff for src/core/ipc.ts"]').getByRole('button', { name: 'Blame' })).toBeEnabled();
});

test('the status bar shows the AI connection state once AI is configured and tested', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const chip = page.locator('[data-ai-status]');
  await expect(chip).toHaveAttribute('data-ai-status', 'untested');
  await expect(chip).toHaveText('Ollama');
  await chip.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Test connection' })).toBeVisible();
  await dialog.getByRole('combobox').first().click();
  await page.getByRole('option', { name: /Installed AI CLI/ }).click();
  await expect(chip).toHaveAttribute('data-ai-status', 'unconfigured');
  await expect(chip).toHaveText(/Set up AI/);
  await dialog.getByRole('button', { name: /Claude Code/ }).click();
  await expect(chip).toHaveAttribute('data-ai-status', 'untested');
  await expect(chip).toHaveText('Claude Code');
  await dialog.getByRole('button', { name: 'Test connection' }).click();
  await expect(dialog.getByText('Reachable', { exact: true })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await expect(chip).toHaveAttribute('data-ai-status', 'ok');
  await expect(chip).toHaveText('Claude Code');
  await chip.click();
  await dialog.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Ollama', exact: true }).click();
  await expect(dialog.getByText('Settings changed since the last test')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chip).toHaveAttribute('data-ai-status', 'stale');
  await expect(chip).toHaveText('Ollama');
  await page.reload();
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.locator('[data-ai-status]')).toHaveAttribute('data-ai-status', 'stale', { timeout: 10_000 });
});

test('the checked-out branch chip is filled while other local chips stay tinted', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const headChip = page.getByTitle(/^main · local/).first();
  const otherChip = page.getByTitle(/^feature\/diff-viewer · local/).first();
  const opacity = (color: string) => Number(color.split(',')[3]?.replace(')', '') ?? '1');
  const headBg = await headChip.evaluate((el) => getComputedStyle(el).backgroundColor);
  const otherBg = await otherChip.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(headBg).not.toBe(otherBg);
  expect(opacity(headBg)).toBe(1);
  expect(opacity(otherBg)).toBeLessThan(1);
});

test('double-clicking a separated origin chip offers to reset the local branch', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByTitle(/origin\/main — double-click to reset main to it/).first().dblclick();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Reset branch to its remote?')).toBeVisible();
  await expect(dialog.getByText(/2 commits only on the local branch will be lost/)).toBeVisible();
  await expect(dialog.getByText(/Hard reset to origin\/main/)).toBeVisible();
  const box = await dialog.boundingBox();
  const button = await dialog.getByRole('button', { name: 'Reset branch' }).boundingBox();
  if (!box || !button) throw new Error('dialog geometry missing');
  expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width + 1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});

test('the diff header opens the history of the file being viewed', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('CommitGraph.tsx').first().click();
  const diff = page.locator('section[aria-label^="Diff for"]');
  await expect(diff).toBeVisible();
  await diff.getByRole('button', { name: 'File history' }).click();
  await expect(page.locator('section[aria-label^="History of"]')).toBeVisible();
  await expect(page.getByLabel('History of src/features/graph/CommitGraph.tsx')).toBeVisible();
  await expect(diff).toBeHidden();
});

test('a single file can be stashed from its row menu and the toolbar pops the latest stash', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await page.getByText('ipc.ts', { exact: true }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Stash this file/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Stash selected changes')).toBeVisible();
  await expect(dialog.getByText('ipc.ts', { exact: true })).toBeVisible();
  await expect(dialog.getByText('src/core', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  const pop = page.getByRole('button', { name: 'Pop latest stash' });
  await expect(pop).toBeEnabled();
  await pop.hover();
  await expect(page.getByRole('tooltip').filter({ hasText: 'WIP on main: experiment with lane colors' })).toBeVisible();
  await pop.click();
  await expect(page.getByText('Pop stash complete')).toBeVisible();
});

test('shift-click selects a range of working copy files and the menu acts on all of them', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await page.getByText('ipc.ts', { exact: true }).first().click();
  await page.getByText('Architecture.md', { exact: true }).first().click({ modifiers: ['Shift'] });
  await expect(page.locator('[data-selected-file-row]')).toHaveCount(3);

  await page.getByText('palette-seed.sql', { exact: true }).first().click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Stage 3 files' })).toBeVisible();
  await page.getByRole('menuitem', { name: /Stash 3 files/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Stash selected changes')).toBeVisible();
  await expect(dialog.getByText('ipc.ts', { exact: true })).toBeVisible();
  await expect(dialog.getByText('palette-seed.sql', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Architecture.md', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.locator('[data-selected-file-row]').getByText('ipc.ts', { exact: true }).click();
  await expect(page.locator('[data-selected-file-row]')).toHaveCount(1);
});

test('the working copy filter narrows both lists and shows counts', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await expect(page.getByPlaceholder('Filter changed files…')).toHaveCount(0);
  await page.getByRole('button', { name: 'Filter files' }).click();
  const filter = page.getByPlaceholder('Filter changed files…');
  await expect(filter).toBeFocused();
  await filter.fill('graph');
  await expect(page.getByText('CommitGraph.tsx', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('ipc.ts', { exact: true })).toHaveCount(0);
  await expect(page.getByText('No changes match the filter.')).toBeVisible();
  const staged = demoStatus.files.filter((file) => file.staged);
  const stagedShown = filterFiles(staged, (file) => file.path, 'graph');
  await expect(page.getByText(/^Staged/).locator('..')).toContainText(
    `${stagedShown.length} of ${staged.length}`,
  );

  await page.getByRole('button', { name: 'Clear filter' }).click();
  await expect(filter).toHaveValue('');
  await expect(page.getByText('ipc.ts', { exact: true }).first()).toBeVisible();
  await page.getByRole('row').first().click();
  await expect(filter).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to working copy' }).click();
  await expect(page.getByPlaceholder('Filter changed files…')).toBeVisible();
  await expect(page.getByPlaceholder('Filter changed files…')).not.toBeFocused();
  await page.getByPlaceholder('Filter changed files…').press('Escape');
  await expect(page.getByPlaceholder('Filter changed files…')).toHaveCount(0);
});

test('the commit file list can be filtered by path', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('feat(graph): virtualize commit rows').first().click();

  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector.getByText('GraphRow.tsx', { exact: true })).toBeVisible();
  await inspector.getByRole('button', { name: 'Filter files' }).click();
  const filter = inspector.getByPlaceholder('Filter files…');
  await filter.fill('docs');
  await expect(inspector.getByText('Architecture.md', { exact: true })).toBeVisible();
  await expect(inspector.getByText('GraphRow.tsx', { exact: true })).toHaveCount(0);
  await expect(inspector.getByText('1 of 5')).toBeVisible();

  await filter.press('Escape');
  await expect(filter).toHaveValue('');
  await expect(inspector.getByText('GraphRow.tsx', { exact: true })).toBeVisible();
  await inspector.getByRole('button', { name: 'Hide file filter' }).click();
  await expect(inspector.getByPlaceholder('Filter files…')).toHaveCount(0);
});

test('right-clicking a commit file offers the working copy file actions', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('feat(graph): virtualize commit rows').first().click();

  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await inspector.getByText('GraphRow.tsx', { exact: true }).click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'File history' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /Show in (Finder|file manager)/ })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Copy path' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Copy absolute path' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /Apply this file/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('a stash lists its files and one file can be restored on its own', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  await expect(page.getByText('feat(graph): virtualize commit rows').first()).toBeVisible();
  await page.getByText('WIP on main: experiment with lane colors').first().click();
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector.getByText('This is a stash.', { exact: false })).toBeVisible();
  const restore = inspector.getByRole('button', { name: 'Apply src/features/graph/GraphRow.tsx from the stash' });
  await inspector.getByText('GraphRow.tsx', { exact: true }).hover();
  await restore.click();
  await expect(page.getByText('Applied GraphRow.tsx from the stash')).toBeVisible();

  await inspector.getByRole('checkbox', { name: 'Select src/features/graph/CommitGraph.tsx to apply' }).click();
  await inspector.getByText('Architecture.md', { exact: true }).click({ modifiers: ['Shift'] });
  await expect(inspector.getByText('4 of 5 selected')).toBeVisible();
  await inspector.getByRole('button', { name: 'Apply 4 files' }).click();
  await expect(page.getByText('Applied 4 files from the stash')).toBeVisible();
  await expect(inspector.getByText('This is a stash.', { exact: false })).toBeVisible();
});

test('staged files can be discarded from the row, the menu and the header', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const stagedDiscard = page.getByRole('button', { name: 'Discard src/features/graph/CommitGraph.tsx' });
  await page.getByText('CommitGraph.tsx', { exact: true }).first().hover();
  await stagedDiscard.click({ force: true });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Discard changes?')).toBeVisible();
  await expect(dialog.getByText(/back to the last commit/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.getByText('CommitGraph.tsx', { exact: true }).first().click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /Discard changes/ })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Discard all staged changes' }).click();
  const stagedCount = demoStatus.files.filter((file) => file.staged).length;
  const stagedNoun = stagedCount === 1 ? 'change' : 'changes';
  await expect(
    dialog.getByText(`Discard all ${stagedCount} staged ${stagedNoun}?`),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('the sidebar comes back after a relaunch that happened with a diff open', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('complementary', { name: 'Branches and refs' })).toBeVisible();
  await page.getByText('ipc.ts', { exact: true }).first().click();
  await expect(page.locator('section[aria-label^="Diff for"]')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Branches and refs' })).toBeHidden();
  await page.waitForTimeout(300);

  await page.reload();
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('complementary', { name: 'Branches and refs' })).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('angkorgit-ui') ?? '{}'));
  expect(stored.state?.sidebarOpen).toBe(true);
});

test('a stash shows up in the graph with its own node and a menu to pop it', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const chip = page.getByRole('table', { name: 'Commits' }).getByTitle(/^WIP on main: experiment with lane colors/);
  await expect(chip).toBeVisible();
  const row = chip.locator('xpath=ancestor::*[@role="row"]');
  await expect(row.getByRole('img', { name: 'Stash' })).toBeVisible();
  await row.click({ button: 'right', position: { x: 400, y: 10 } });
  await expect(page.getByRole('menuitem', { name: 'Apply stash (keep it)' })).toBeVisible();
  await page.keyboard.press('Escape');
  await chip.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Apply stash (keep it)' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Pop stash' }).click();
  await expect(page.getByText('Pop stash done')).toBeVisible();
});

test('arrow keys walk from the graph into a commit\u2019s files and back', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const rows = page.getByRole('row');
  await rows.first().click();
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  const secondHash = (await rows.nth(1).locator('button.font-mono').innerText()).trim();
  await expect(page.getByRole('complementary', { name: 'Inspector' }).getByText(secondHash.slice(0, 7))).toBeVisible();

  await page.keyboard.press('ArrowRight');
  const files = page.getByLabel('Commit files');
  await expect(files).toBeFocused();
  const firstDiff = page.locator('section[aria-label="Diff for src/features/graph/CommitGraph.tsx"]');
  const secondDiff = page.locator('section[aria-label="Diff for src/features/graph/GraphRow.tsx"]');
  await expect(firstDiff).toBeVisible();

  await page.keyboard.press('ArrowDown');
  await expect(secondDiff).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect(firstDiff).toBeVisible();

  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('ArrowRight');
  }
  await expect(firstDiff).toBeVisible();
  await expect(secondDiff).toHaveCount(0);
  await expect(files).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('section[aria-label^="Diff for"]')).toHaveCount(0);
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(rows.nth(1).locator('button.font-mono')).toHaveText(secondHash);
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(2)).toHaveAttribute('aria-selected', 'true');
});

test('settings can install the command line tool', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Git', exact: true }).click();
  await expect(dialog.getByText('Command line tool')).toBeVisible();
  await expect(dialog.getByText('angkorgit open [path]')).toBeVisible();
  await expect(dialog.getByText(/angkorgit clone \[-b branch\]/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(dialog.getByText('/usr/local/bin/angkorgit')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Uninstall', exact: true })).toBeVisible();
});

test('settings lists detected editors and the toolbar opens in the chosen one', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Open in Visual Studio Code' })).toBeVisible();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Git', exact: true }).click();
  await expect(dialog.getByText('External editor')).toBeVisible();
  const zed = dialog.getByRole('button', { name: /^Zed/ });
  await expect(zed).toBeVisible();
  await zed.click();
  await expect(zed).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');

  await expect(page.getByRole('button', { name: 'Open in Zed' })).toBeVisible();
  await page.getByRole('button', { name: 'Editor options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Open in Visual Studio Code' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Open in Zed' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('the pull button offers merge and rebase', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Pull options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Pull with merge' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Pull with rebase' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('the status bar says when the repository was last fetched', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-last-fetch]')).toHaveText(/Fetched just now/);
});

test('auto fetch tries all remotes again after a partial failure', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.locator('[data-last-fetch]')).toHaveText(/Fetched just now/);
  await page.clock.install();

  await page.evaluate(async () => {
    const [{ ipc }, { useRepo }] = await Promise.all([
      import('/src/core/ipc.ts'),
      import('/src/features/repository/store.ts'),
    ]);
    const tracker = window as unknown as { __autoFetchCalls: string[] };
    tracker.__autoFetchCalls = [];
    ipc.fetch = async (_path, name) => {
      tracker.__autoFetchCalls.push(name);
      if (name === 'upstream') throw new Error('unavailable');
      return { status: 'ok', message: 'Fetched origin' };
    };
    useRepo.setState({
      lastFetchAt: null,
      remotes: [
        { name: 'origin', url: 'git@github.com:demo/angkorgit.git' },
        { name: 'upstream', url: 'git@github.com:demo/upstream.git' },
      ],
    });
  });

  const calls = () => page.evaluate(() => (window as unknown as { __autoFetchCalls: string[] }).__autoFetchCalls);
  await expect.poll(calls).toEqual(['origin', 'upstream']);
  await expect(page.locator('[data-last-fetch]')).toHaveText(/Fetched just now/);
  await expect(page.locator('[data-fetch-status]')).toHaveText(/Fetch incomplete/);

  await page.clock.runFor(61_000);
  await expect.poll(calls).toEqual(['origin', 'upstream', 'origin', 'upstream']);
});

test('partial fetches keep the timestamp and name failed remotes without raw errors', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.locator('[data-last-fetch]')).toHaveText(/Fetched just now/);

  await page.evaluate(async () => {
    const [{ ipc }, { useRepo }, { useSettings }] = await Promise.all([
      import('/src/core/ipc.ts'),
      import('/src/features/repository/store.ts'),
      import('/src/features/settings/store.ts'),
    ]);
    useSettings.getState().setAutoFetchMinutes(0);
    ipc.remotes = async () => [
      { name: 'origin', url: 'git@github.com:demo/angkorgit.git' },
      { name: 'upstream', url: 'git@github.com:demo/upstream.git' },
    ];
    ipc.fetch = async (_path, name) => {
      if (name === 'upstream') throw new Error('private token expired');
      return { status: 'ok', message: 'Fetched origin' };
    };
    await useRepo.getState().refresh();
  });

  const fetchButton = page.getByRole('button', { name: 'Fetch', exact: true });
  await fetchButton.click();
  await expect(page.locator('[data-last-fetch]')).toHaveText(/Fetched just now/);
  const incomplete = page.locator('[data-fetch-status]');
  await expect(incomplete).toHaveText(/Fetch incomplete/);
  await expect(incomplete).toHaveClass(/text-faint/);
  await incomplete.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Failed to fetch: upstream');

  await page.evaluate(async () => {
    const { ipc } = await import('/src/core/ipc.ts');
    ipc.fetch = async () => { throw new Error('offline libgit2 detail'); };
  });
  await fetchButton.click();
  await expect(page.locator('[data-last-fetch]')).toBeVisible();
  await incomplete.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Failed to fetch: origin, upstream');

  await page.evaluate(async () => {
    const { useRepo } = await import('/src/features/repository/store.ts');
    useRepo.setState({ lastFetchAt: Date.now() - 2 * 60 * 60_000 });
  });
  await expect(page.locator('[data-last-fetch]')).not.toHaveText(/Fetched just now/);
  await page.getByRole('button', { name: 'Pull', exact: true }).click();
  await expect(page.locator('[data-last-fetch]')).toHaveText(/Fetched just now/);
  await expect(incomplete).toHaveText(/Fetch incomplete/);

  await page.evaluate(async () => {
    const { ipc } = await import('/src/core/ipc.ts');
    ipc.fetch = async () => ({ status: 'ok', message: 'Fetched' });
  });
  await fetchButton.click();
  await expect(incomplete).toHaveCount(0);

  await page.evaluate(async () => {
    const [{ ipc }, { useRepo }] = await Promise.all([
      import('/src/core/ipc.ts'),
      import('/src/features/repository/store.ts'),
    ]);
    ipc.remotes = async () => [];
    await useRepo.getState().refresh();
  });
  await expect(fetchButton).toBeDisabled();
  await page.mouse.move(0, 0);
  await fetchButton.locator('..').hover();
  await expect(page.getByRole('tooltip')).toHaveText('No remotes configured');
});

test('the diff header opens blame inside file history with authors per hunk', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('CommitGraph.tsx').first().click();
  await page.locator('section[aria-label^="Diff for"]').getByRole('button', { name: 'Blame' }).click();
  const history = page.locator('section[aria-label^="History of"]');
  await expect(history).toBeVisible();
  await expect(history.getByRole('button', { name: 'Blame view' })).toHaveAttribute('aria-pressed', 'true');
  await expect(history.locator('[data-working-copy-row]')).toHaveClass(/border-l-primary/);
  const pane = history.locator('[data-blame-pane]');
  await expect(pane.locator('[data-blame-line="1"]')).toBeVisible();
  const authors = pane.getByRole('button', { name: /^Open commit [0-9a-f]+$/ });
  await expect(authors.first()).toBeVisible();
  expect(await authors.count()).toBeGreaterThan(1);
  await expect(pane.getByText('Not committed yet')).toBeVisible();

  await history.locator('li[data-index="0"] [role="button"]').first().click();
  await expect(pane.getByText('Not committed yet')).toHaveCount(0);
  await expect(history.locator('[data-working-copy-row]')).not.toHaveClass(/border-l-primary/);

  await pane.locator('[data-blame-line="1"]').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Blame at this commit' })).toBeVisible();
  await page.keyboard.press('Escape');

  await history.getByRole('button', { name: 'Diff view' }).click();
  await expect(history.locator('[data-blame-pane]')).toHaveCount(0);
  await expect(history.getByRole('button', { name: 'Inline diff' })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(history).toBeHidden();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible();
});

test('the palette offers Blame… and picks a file', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Command palette' }).click();
  await page.getByPlaceholder('Type a command or branch name…').fill('Blame');
  await page.getByText('Blame…', { exact: true }).click();
  const picker = page.getByPlaceholder('Search a file to blame…');
  await expect(picker).toBeVisible();
  await picker.fill('App.tsx');
  await page.getByText('src/app/App.tsx', { exact: true }).click();
  const history = page.locator('section[aria-label="History of src/app/App.tsx"]');
  await expect(history).toBeVisible();
  await expect(history.locator('[data-blame-pane] [data-blame-line="1"]')).toBeVisible();
});

test('the remotes section offers Add remote and opens the add dialog', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const remotesSection = page.locator('[data-sidebar-section-header]').filter({
    has: page.getByRole('button', { name: /^Remotes/ }),
  });
  const addRemote = remotesSection.getByRole('button', { name: 'Add remote', exact: true });
  await addRemote.focus();
  await addRemote.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add remote' })).toBeVisible();
  await expect(dialog.getByPlaceholder('upstream')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Add remote', exact: true })).toBeDisabled();
  await dialog.getByPlaceholder('upstream').fill('upstream');
  await dialog.getByPlaceholder('https://github.com/user/repo.git').fill('https://github.com/demo/upstream.git');
  await expect(dialog.getByRole('button', { name: 'Add remote', exact: true })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('the terminal focuses on open and reopen and offers its right-click actions', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Toggle terminal' }).click();
  const host = page.locator('.terminal-host');
  await expect(host).toBeVisible();
  await expect(host.locator('.xterm-helper-textarea')).toBeFocused();
  await page.keyboard.type('first-open');
  await expect(host.locator('.xterm-rows')).toContainText('first-open');
  await page.getByRole('button', { name: 'Close terminal' }).click();
  await expect(host).toBeHidden();
  await page.getByRole('button', { name: 'Toggle terminal' }).click();
  await expect(host.locator('.xterm-helper-textarea')).toBeFocused();
  await page.keyboard.type('-reopened');
  await expect(host.locator('.xterm-rows')).toContainText('first-open-reopened');
  await host.click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'Copy' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Paste' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Select all' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Clear terminal' }).click();
  await expect(menu).toBeHidden();
});

test('settings remembers a clone destination and the clone dialog starts there', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Git', exact: true }).click();
  await expect(dialog.getByText('Clone destination')).toBeVisible();
  await expect(dialog.getByText(/Not set/)).toBeVisible();
  await page.evaluate(() => {
    window.prompt = () => '/tmp/repos';
  });
  await dialog.getByRole('button', { name: 'Choose folder' }).click();
  await expect(dialog.getByText('/tmp/repos')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByText('Clone repository', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Destination folder')).toHaveValue('/tmp/repos');
});

async function openCloneWithTwoAccounts(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const { ipc } = await import('/src/core/ipc.ts');
    const accounts = await ipc.accountList();
    ipc.accountList = async () => [...accounts, {
      host: 'github.com', username: 'demo-work', provider: 'github', verified: true,
    }];
    const accountRepositories = ipc.accountRepositories;
    ipc.accountRepositories = async (account, cursor) => account.username === 'demo-work'
      ? {
          repositories: ['temple-labs/billing-service', 'temple-labs/angkorgit']
            .map((fullName) => ({ fullName, cloneUrl: `https://github.com/${fullName}.git` })),
          next: null,
          skipped: 0,
        }
      : accountRepositories(account, cursor);
  });
  await page.getByText('Clone repository', { exact: true }).first().click();
  return page.getByRole('dialog', { name: 'Clone repository' });
}

test('clone from saved accounts keeps the selected account when another list finishes late', async ({ page }) => {
  const dialog = await openCloneWithTwoAccounts(page);
  await page.evaluate(async () => {
    const { ipc } = await import('/src/core/ipc.ts');
    const accountRepositories = ipc.accountRepositories;
    const cloneRepository = ipc.cloneRepository;
    const state = window as unknown as { finishPersonalList: () => void; cloneArgs?: unknown[] };
    const personalListGate = new Promise<void>((resolve) => { state.finishPersonalList = resolve; });
    ipc.accountRepositories = async (account) => {
      if (account.username === 'demo-user') {
        await personalListGate;
      }
      return accountRepositories(account);
    };
    ipc.cloneRepository = async (...args) => {
      state.cloneArgs = args;
      return cloneRepository(...args);
    };
  });
  await dialog.getByRole('button', { name: 'Browse saved accounts' }).click();
  const account = dialog.getByRole('combobox', { name: 'Saved account' });
  await account.click();
  await page.getByRole('option', { name: 'demo-user on github.com' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Loading repositories…');
  await account.click();
  await page.getByRole('option', { name: 'demo-work on github.com' }).click();
  const search = dialog.getByPlaceholder('Search repositories…');
  await search.fill('temple-labs/billing');
  await expect(dialog.getByRole('option', { name: 'temple-labs/billing-service' })).toBeVisible();
  await page.evaluate(() => (window as unknown as { finishPersonalList: () => void }).finishPersonalList());
  await expect(dialog.getByRole('listbox', { name: 'Repositories' }))
    .toHaveText('temple-labs/billing-service');
  await expect(dialog.getByRole('option', { name: 'demo/temple-ui' })).not.toBeVisible();
  await search.press('Enter');
  await expect(dialog.getByRole('textbox', { name: 'Repository URL' }))
    .toHaveValue('https://github.com/temple-labs/billing-service.git');
  await expect(dialog.getByText('demo-work on github.com', { exact: true }).filter({ visible: true })).toBeVisible();
  await dialog.getByPlaceholder('Destination folder').fill('/tmp/repos');
  await dialog.getByPlaceholder('Branch (optional)').fill('develop');
  await dialog.getByRole('button', { name: 'Clone', exact: true }).click();
  await expect(page.getByText('Repository cloned')).toBeVisible();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { cloneArgs: unknown[] }).cloneArgs)).toEqual([
    'https://github.com/temple-labs/billing-service.git',
    '/tmp/repos/billing-service',
    'develop',
    { host: 'github.com', username: 'demo-work' },
  ]);
});

test('clone from saved accounts can retry and editing the URL clears the picked account', async ({ page }) => {
  const dialog = await openCloneWithTwoAccounts(page);
  await page.evaluate(async () => {
    const { ipc } = await import('/src/core/ipc.ts');
    const accountRepositories = ipc.accountRepositories;
    const cloneRepository = ipc.cloneRepository;
    const state = window as unknown as { cloneListOffline: boolean; cloneArgs?: unknown[] };
    state.cloneListOffline = true;
    ipc.accountRepositories = async (account) => {
      if (state.cloneListOffline) {
        throw new Error('Could not reach GitHub. Check your connection and try again.');
      }
      return accountRepositories(account);
    };
    ipc.cloneRepository = async (...args) => {
      state.cloneArgs = args;
      return cloneRepository(...args);
    };
  });
  const url = dialog.getByRole('textbox', { name: 'Repository URL' });
  await url.fill('git@github.com:demo/manual.git');
  await dialog.getByRole('button', { name: 'Browse saved accounts' }).click();
  await dialog.getByRole('combobox', { name: 'Saved account' }).click();
  await page.getByRole('option', { name: 'demo-work on github.com' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Could not reach GitHub');
  await expect(url).toHaveValue('git@github.com:demo/manual.git');
  await page.evaluate(() => {
    (window as unknown as { cloneListOffline: boolean }).cloneListOffline = false;
  });
  await dialog.getByRole('button', { name: 'Retry' }).click();
  const search = dialog.getByPlaceholder('Search repositories…');
  await search.fill('no such repository');
  await expect(dialog.getByText('No matching repositories.')).toBeVisible();
  await search.fill('angkorgit');
  await dialog.getByRole('option', { name: 'temple-labs/angkorgit' }).click();
  await expect(dialog.getByText('demo-work on github.com', { exact: true }).filter({ visible: true })).toBeVisible();
  await url.fill('git@github.com:demo/manual.git');
  await expect(dialog.getByText('demo-work on github.com', { exact: true }).filter({ visible: true })).toBeHidden();
  await dialog.getByPlaceholder('Destination folder').fill('/tmp/repos');
  await url.press('Enter');
  await expect(page.getByText('Repository cloned')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { cloneArgs: unknown[] }).cloneArgs)).toEqual([
    'git@github.com:demo/manual.git', '/tmp/repos/manual', null, null,
  ]);
});

test('clone from saved accounts caches pages and keeps results when a later page fails', async ({ page }) => {
  const dialog = await openCloneWithTwoAccounts(page);
  await page.evaluate(async () => {
    const { ipc } = await import('/src/core/ipc.ts');
    const original = ipc.accountRepositories;
    const state = window as unknown as { repositoryRequests: string[]; rateLimited: boolean };
    state.repositoryRequests = [];
    state.rateLimited = true;
    ipc.accountRepositories = async (account, cursor) => {
      state.repositoryRequests.push(`${account.username}:${cursor ? 'next' : 'first'}`);
      if (account.username !== 'demo-work') return original(account, cursor);
      if (cursor && state.rateLimited) throw new Error('GitHub rate limit (429).');
      const repo = cursor ? 'temple-labs/second-page' : 'temple-labs/first-page';
      return {
        repositories: [{ fullName: repo, cloneUrl: `https://github.com/${repo}.git` }],
        next: cursor ? null : { kind: 'github', url: 'https://api.github.com/user/repos?page=2' },
        skipped: cursor ? 1 : 0,
      };
    };
  });

  const browse = dialog.getByRole('button', { name: 'Browse saved accounts' });
  const account = dialog.getByRole('combobox', { name: 'Saved account' });
  const first = dialog.getByRole('option', { name: 'temple-labs/first-page' });
  const requests = () => page.evaluate(() => (window as unknown as { repositoryRequests: string[] }).repositoryRequests);
  await browse.click();
  await account.click();
  await page.getByRole('option', { name: 'demo-work on github.com' }).click();
  await expect(first).toBeVisible();
  expect(await requests()).toEqual(['demo-work:first']);
  await dialog.getByRole('button', { name: 'Load more' }).click();
  await expect(dialog.getByRole('alert')).toContainText('429');
  await expect(first).toBeVisible();
  await page.evaluate(() => { (window as unknown as { rateLimited: boolean }).rateLimited = false; });
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog.getByRole('option', { name: 'temple-labs/second-page' })).toBeVisible();
  await expect(dialog.getByText('One repository had an invalid clone address.')).toBeVisible();

  await account.click();
  await page.getByRole('option', { name: 'demo-user on github.com' }).click();
  await expect(dialog.getByRole('option', { name: 'demo/temple-ui' })).toBeVisible();
  await account.click();
  await page.getByRole('option', { name: 'demo-work on github.com' }).click();
  await expect(first).toBeVisible();
  await browse.click();
  await browse.click();
  await expect(first).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByText('Clone repository', { exact: true }).first().click();
  await browse.click();
  await account.click();
  await page.getByRole('option', { name: 'demo-work on github.com' }).click();
  await expect(first).toBeVisible();
  expect(await requests()).toEqual(['demo-work:first', 'demo-work:next', 'demo-work:next', 'demo-user:first']);
});

test('searching saved account repositories loads the remaining pages until the list is complete', async ({ page }) => {
  const dialog = await openCloneWithTwoAccounts(page);
  await page.evaluate(async () => {
    const { ipc } = await import('/src/core/ipc.ts');
    const original = ipc.accountRepositories;
    const state = window as unknown as { pageRequests: number[]; releaseSecondPage: () => void };
    state.pageRequests = [];
    const secondPageGate = new Promise<void>((resolve) => { state.releaseSecondPage = resolve; });
    ipc.accountRepositories = async (account, cursor) => {
      if (account.username !== 'demo-work') return original(account, cursor);
      const page = cursor?.kind === 'github' ? Number(new URL(cursor.url).searchParams.get('page')) : 1;
      state.pageRequests.push(page);
      if (page === 2) await secondPageGate;
      const repo = ['temple-labs/recent-api', 'temple-labs/payments', 'temple-labs/old-archive'][page - 1]!;
      return {
        repositories: [{ fullName: repo, cloneUrl: `https://github.com/${repo}.git` }],
        next: page < 3 ? { kind: 'github', url: `https://api.github.com/user/repos?page=${page + 1}` } : null,
        skipped: 0,
      };
    };
  });
  const pageRequests = () => page.evaluate(() => (window as unknown as { pageRequests: number[] }).pageRequests);
  await dialog.getByRole('button', { name: 'Browse saved accounts' }).click();
  await dialog.getByRole('combobox', { name: 'Saved account' }).click();
  await page.getByRole('option', { name: 'demo-work on github.com' }).click();
  await expect(dialog.getByRole('option', { name: 'temple-labs/recent-api' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Load more' })).toBeVisible();
  expect(await pageRequests()).toEqual([1]);

  await dialog.evaluate((root) => {
    const state = window as unknown as { statusRemovals: number; loadMoreShown: number; refreshEnabled: number };
    state.statusRemovals = 0;
    state.loadMoreShown = 0;
    state.refreshEnabled = 0;
    const isLoadMore = (node: Node) => node instanceof HTMLButtonElement && node.textContent?.trim() === 'Load more';
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') {
          const target = record.target as HTMLButtonElement;
          if (target.textContent?.trim() === 'Refresh' && !target.disabled) state.refreshEnabled += 1;
          continue;
        }
        for (const node of record.removedNodes) {
          if (node instanceof Element && (node.matches('[role=status]') || node.querySelector('[role=status]'))) {
            state.statusRemovals += 1;
          }
        }
        for (const node of record.addedNodes) {
          if (isLoadMore(node) || (node instanceof Element && [...node.querySelectorAll('button')].some(isLoadMore))) {
            state.loadMoreShown += 1;
          }
        }
      }
    }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  });
  const searchFlicker = () => page.evaluate(() => {
    const { statusRemovals, loadMoreShown, refreshEnabled } =
      window as unknown as { statusRemovals: number; loadMoreShown: number; refreshEnabled: number };
    return { statusRemovals, loadMoreShown, refreshEnabled };
  });
  await dialog.getByPlaceholder('Search repositories…').fill('archive');
  await expect(dialog.getByRole('button', { name: 'Load more' })).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'Refresh' })).toBeDisabled();
  await expect(dialog.getByText('Searching the remaining repositories…')).toBeVisible();
  await expect(dialog.getByRole('status')).toHaveText('Searching all repositories, 1 loaded…');
  await page.evaluate(() => (window as unknown as { releaseSecondPage: () => void }).releaseSecondPage());
  await expect(dialog.getByRole('option', { name: 'temple-labs/old-archive' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Load more' })).toBeHidden();
  await expect(dialog.getByRole('status')).toHaveCount(0);
  expect(await pageRequests()).toEqual([1, 2, 3]);
  expect(await searchFlicker()).toEqual({ statusRemovals: 1, loadMoreShown: 0, refreshEnabled: 1 });
  await dialog.getByPlaceholder('Search repositories…').fill('');
  await expect(dialog.getByRole('listbox', { name: 'Repositories' }))
    .toHaveText('temple-labs/recent-apitemple-labs/paymentstemple-labs/old-archive');
});

test('Copy as diff copies the selected lines with their +, - and space prefixes', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void ((window as unknown as { __copied: string }).__copied = text) },
    });
  });
  await page.addInitScript(() => {
    (window as unknown as { __kind: (row: HTMLElement) => string }).__kind = (row) => {
      const pane = row.closest('[data-diff-pane]')!;
      const bg = [...pane.querySelectorAll<HTMLElement>('[aria-hidden] > div')].find(
        (el) => el.style.transform === row.style.transform,
      );
      const cls = bg?.className ?? '';
      return cls.includes('bg-diff-add-row') ? '+' : cls.includes('bg-diff-del-row') ? '-' : ' ';
    };
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByText('palette-seed.sql').first().click();
  await page.waitForSelector('[data-diff-layer] [data-diff-row]', { timeout: 10_000 });
  await page.waitForTimeout(500);
  const copied = () => page.evaluate(() => (window as unknown as { __copied: string }).__copied);

  const firstChange = await page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-diff-layer] > [data-diff-row]')];
    const changed = rows.find((row) => (window as unknown as { __kind: (row: HTMLElement) => string }).__kind(row) !== ' ');
    return Number(changed!.dataset.diffRow);
  });
  const rowsText = await page.evaluate(
    (first) =>
      [first - 2, first - 1, first, first + 1, first + 2].map((index) => {
        const row = document.querySelector<HTMLElement>(`[data-diff-layer] > [data-diff-row="${index}"]`)!;
        const prefix = (window as unknown as { __kind: (row: HTMLElement) => string }).__kind(row);
        return `${prefix}${row.textContent}`;
      }),
    firstChange,
  );
  const rowBox = async (index: number) =>
    (await page.locator(`[data-diff-layer] > [data-diff-row="${index}"]`).boundingBox())!;
  const start = await rowBox(firstChange - 2);
  const end = await rowBox(firstChange + 2);
  await page.mouse.move(start.x + 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + 40, end.y + end.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.mouse.click(start.x + 20, start.y + start.height / 2 + start.height, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy as diff' }).click();
  await expect(page.getByText('Copied as diff')).toBeVisible();
  expect(await copied()).toBe(rowsText.join('\n'));
  expect(rowsText.some((line) => /^[+-]/.test(line))).toBe(true);

  await page.mouse.click(start.x + 20, start.y + start.height / 2);
  await page.mouse.click(start.x + 20, start.y + start.height / 2, { button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Copy line' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy as diff' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Side-by-side diff' }).click();
  await page.waitForSelector('[data-diff-pane="new"] [data-diff-layer] [data-diff-row]');
  await page.waitForTimeout(300);
  await page.keyboard.press('n');
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-diff-pane="new"] [data-diff-layer] > [data-diff-row]')].some(
          (row) => (window as unknown as { __kind: (row: HTMLElement) => string }).__kind(row) === '+',
        ),
      ),
    )
    .toBe(true);
  await page.waitForTimeout(700);
  const pair = await page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-diff-pane="new"] [data-diff-layer] > [data-diff-row]')];
    const changed = rows.find((row) => (window as unknown as { __kind: (row: HTMLElement) => string }).__kind(row) === '+')!;
    const index = Number(changed.dataset.diffRow);
    const old = document.querySelector<HTMLElement>(`[data-diff-pane="old"] [data-diff-layer] > [data-diff-row="${index}"]`);
    return { index, added: changed.textContent, removed: old && (window as unknown as { __kind: (row: HTMLElement) => string }).__kind(old) === '-' ? old.textContent : null };
  });
  const newRow = page.locator(`[data-diff-pane="new"] [data-diff-layer] > [data-diff-row="${pair.index}"]`);
  const box = (await newRow.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.mouse.click(box.x + 20, box.y + box.height / 2, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy as diff' }).click();
  expect(pair.removed).not.toBeNull();
  expect(await copied()).toBe(`-${pair.removed}\n+${pair.added}`);
});

test('a diff selection keeps its lines after scrolling away and back', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByText('palette-seed.sql').first().click();
  await expect(page.getByText('temple gold').first()).toBeVisible();

  const scroller = page.locator('section[aria-label^="Diff for"] div.overflow-y-auto');
  await scroller.evaluate((el) => {
    el.scrollTop = Math.max(0, el.scrollTop - 1500);
  });
  const visibleRowIndex = () =>
    scroller.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const rows = [...el.querySelectorAll<HTMLElement>('[data-diff-row]')];
      const visible = rows.find((row) => {
        const rect = row.getBoundingClientRect();
        return rect.top > box.top + 60 && rect.bottom < box.bottom - 120;
      });
      return visible ? Number(visible.dataset.diffRow) : null;
    });
  await expect.poll(visibleRowIndex).not.toBeNull();
  const firstIndex = (await visibleRowIndex()) as number;
  const rowAt = (index: number) => page.locator(`[data-diff-row="${index}"]`);
  const first = await rowAt(firstIndex).boundingBox();
  const last = await rowAt(firstIndex + 3).boundingBox();
  if (!first || !last) throw new Error('diff rows not laid out');
  await page.mouse.move(first.x + 30, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.x + 220, last.y + last.height / 2, { steps: 6 });
  await page.mouse.up();

  const selectionText = () => page.evaluate(() => window.getSelection()?.toString() ?? '');
  const isRange = () => page.evaluate(() => window.getSelection()?.type === 'Range');
  const before = await selectionText();
  expect(before.split('\n')).toHaveLength(4);
  expect(before).toContain('INSERT INTO palette');

  await page.evaluate(() => {
    (window as unknown as { __copied: string | null }).__copied = null;
    document.addEventListener('copy', (e) => {
      (window as unknown as { __copied: string | null }).__copied =
        e.clipboardData?.getData('text/plain') ?? '';
    });
  });
  const copied = () => page.evaluate(() => (window as unknown as { __copied: string | null }).__copied);
  const resetCopied = () =>
    page.evaluate(() => {
      (window as unknown as { __copied: string | null }).__copied = null;
    });

  const top = await scroller.evaluate((el) => el.scrollTop);
  for (const delta of [-4000, 4000]) {
    await scroller.evaluate((el, value) => {
      el.scrollTop = Math.max(0, el.scrollTop + value);
    }, delta);
    await expect(rowAt(firstIndex)).toHaveCount(0);
    await expect.poll(isRange).toBe(true);
    await resetCopied();
    await page.keyboard.press('ControlOrMeta+c');
    await expect.poll(copied).toBe(before);

    await scroller.evaluate((el, value) => {
      el.scrollTop = value;
    }, top);
    await expect(rowAt(firstIndex)).toHaveCount(1);
    await expect.poll(selectionText).toBe(before);
  }
});

test('the AI button writes a new summary and description while editing an earlier commit message', async ({ page }) => {
  let prompt = '';
  let holdAnswer = true;
  let releaseAnswer: (() => void) | null = null;
  await page.route('**/api/chat', async (route) => {
    prompt = route.request().postData() ?? '';
    if (holdAnswer) await new Promise<void>((resolve) => { releaseAnswer = resolve; });
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ message: { content: 'perf(graph): mount only visible rows\n\nRows outside the viewport stay unmounted.' } }),
    });
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  const summary = inspector.getByLabel('Commit summary');

  await page.getByText('feat(graph): virtualize commit rows').first().click();
  await expect(inspector.getByRole('heading', { name: 'feat(graph): virtualize commit rows' })).toBeVisible();
  await inspector.getByRole('button', { name: 'Edit commit message' }).click();
  await inspector.getByRole('button', { name: 'Generate commit message with AI' }).click();
  await expect(summary).toBeFocused();
  await summary.press('Escape');
  await expect(inspector.getByRole('heading', { name: 'feat(graph): virtualize commit rows' })).toBeVisible();
  releaseAnswer?.();

  holdAnswer = false;
  await inspector.getByRole('button', { name: 'Edit commit message' }).click();
  await inspector.getByRole('button', { name: 'Generate commit message with AI' }).click();
  await expect(summary).toHaveValue('perf(graph): mount only visible rows');
  await expect(inspector.getByLabel('Commit description')).toHaveValue('Rows outside the viewport stay unmounted.');
  expect(prompt).toContain('+++ ');
  await inspector.getByRole('button', { name: 'Save message' }).click();
  await expect(inspector.getByRole('heading', { name: 'perf(graph): mount only visible rows' })).toBeVisible();
});

test('an unpushed commit message can be edited in place and a pushed one asks before rewriting', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const inspector = page.getByRole('complementary', { name: 'Inspector' });

  await page.getByText('refactor(core): extract lane allocator').first().click();
  const pushedHeading = inspector.getByRole('heading', { name: 'refactor(core): extract lane allocator' });
  await expect(pushedHeading).toBeVisible();
  await inspector.getByRole('button', { name: 'Edit commit message' }).click();
  await inspector.getByLabel('Commit summary').fill('refactor(core): extract lane allocator, reworded');
  await inspector.getByRole('button', { name: 'Save message' }).click();
  const rewrite = page.getByRole('dialog').filter({ hasText: 'Rewrite a pushed commit?' });
  await expect(rewrite).toBeVisible();
  await expect(rewrite.getByText('force push')).toBeVisible();
  await rewrite.getByRole('button', { name: 'Cancel' }).click();
  await expect(rewrite).toHaveCount(0);
  await expect(inspector.getByLabel('Commit summary')).toHaveValue('refactor(core): extract lane allocator, reworded');
  await inspector.getByLabel('Commit summary').press('Escape');
  await expect(pushedHeading).toBeVisible();

  await page.getByText('feat(graph): virtualize commit rows').first().click();
  const heading = inspector.getByRole('heading', { name: 'feat(graph): virtualize commit rows' });
  await expect(heading).toBeVisible();
  await expect(inspector.getByRole('button', { name: 'Edit commit message' })).toBeEnabled();

  await heading.dblclick();
  const summary = inspector.getByLabel('Commit summary');
  await expect(summary).toBeFocused();
  await expect(summary).toHaveValue('feat(graph): virtualize commit rows');
  await expect(inspector.getByRole('button', { name: 'Save message' })).toBeDisabled();
  await summary.press('Escape');
  await expect(inspector.getByLabel('Commit summary')).toHaveCount(0);
  await expect(heading).toBeVisible();

  await inspector.getByRole('button', { name: 'Edit commit message' }).click();
  await inspector.getByLabel('Commit summary').fill('feat(graph): virtualize commit rows, faster');
  const description = inspector.getByLabel('Commit description');
  const before = (await description.boundingBox())!.height;
  const handle = inspector.getByRole('separator', { name: 'Resize description' });
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 90, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await description.boundingBox())!.height).toBeGreaterThan(before + 60);
  await handle.dblclick();
  await expect.poll(async () => (await description.boundingBox())!.height).toBe(before);
  await description.fill('Rows outside the viewport are never mounted.');
  await inspector.getByRole('button', { name: 'Save message' }).click();

  await expect(inspector.getByRole('heading', { name: 'feat(graph): virtualize commit rows, faster' })).toBeVisible();
  await expect(inspector.getByText('Rows outside the viewport are never mounted.')).toBeVisible();
  await expect(page.getByText('feat(graph): virtualize commit rows, faster')).toHaveCount(2);
});

test('the GitHub account form offers fine-grained and classic token pages', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Authentication', exact: true }).click();
  await dialog.getByRole('button', { name: 'Add account' }).click();
  await expect(dialog.getByPlaceholder('Paste the token')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Create one' })).toHaveAttribute('href', /settings\/tokens\/new/);
  await expect(dialog.getByRole('link', { name: 'fine-grained token' })).toHaveAttribute(
    'href',
    'https://github.com/settings/personal-access-tokens/new',
  );
  await expect(dialog.getByText(/Contents and Pull requests set to read and write/)).toBeVisible();
  await dialog.getByText('Token', { exact: true }).click();
  await expect(dialog.getByPlaceholder('Paste the token')).toBeFocused();
});

test('the fonts card changes the interface, code and terminal fonts and remembers them', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Toggle terminal' }).click();
  const rows = page.locator('.terminal-host .xterm-rows');
  await expect(rows).toBeVisible();
  await expect.poll(() => rows.evaluate((el) => getComputedStyle(el).fontSize)).toBe('12px');
  const rootVar = (name: string) =>
    page.evaluate((v) => getComputedStyle(document.documentElement).getPropertyValue(v), name);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Appearance', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Reset fonts' })).toHaveCount(0);

  await dialog.getByRole('combobox', { name: 'Interface font' }).click();
  await expect(page.getByText('Fonts', { exact: true }).last()).toBeVisible();
  await page.getByRole('option', { name: 'Helvetica Neue' }).click();
  await expect.poll(() => rootVar('--font-sans')).toContain('Helvetica Neue');

  await dialog.getByRole('combobox', { name: 'Code font' }).click();
  await expect(page.getByText('Other fonts', { exact: true })).toBeVisible();
  await page.getByRole('option', { name: 'Fira Code' }).click();
  await expect.poll(() => rootVar('--font-mono')).toContain('Fira Code');
  await expect.poll(() => rows.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Fira Code');
  await expect(dialog.getByRole('combobox', { name: 'Terminal font', exact: true })).toContainText('Fira Code');

  await dialog.getByRole('combobox', { name: 'Terminal font', exact: true }).click();
  await page.getByRole('option', { name: 'Menlo' }).click();
  const preview = dialog.locator('[data-terminal-font-preview]');
  await expect.poll(() => preview.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Menlo');
  await dialog.getByRole('combobox', { name: 'Terminal font size' }).click();
  await page.getByRole('option', { name: '16 px' }).click();
  await expect.poll(() => rows.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Menlo');
  await expect.poll(() => rows.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.reload();
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => rootVar('--font-sans')).toContain('Helvetica Neue');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const reopened = page.getByRole('dialog');
  await reopened.getByRole('button', { name: 'Appearance', exact: true }).click();
  await expect(reopened.getByRole('combobox', { name: 'Terminal font', exact: true })).toContainText('Menlo');
  await reopened.getByRole('button', { name: 'Reset fonts' }).click();
  await expect.poll(() => rootVar('--font-sans')).not.toContain('Helvetica Neue');
  await expect(reopened.getByRole('combobox', { name: 'Interface font' })).toContainText('Inter');
  await expect(reopened.getByRole('button', { name: 'Reset fonts' })).toHaveCount(0);
});

test('sidebar section headers carry a gold icon tile and a count badge, with no dividers or fills', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const sections = page.locator('[data-sidebar-section]');
  await expect(sections).toHaveCount(7);
  const borders = await sections.evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopWidth));
  expect(borders).toEqual(borders.map(() => '0px'));
  const transparent = (fill: string) => fill === 'rgba(0, 0, 0, 0)' || fill === 'transparent';
  const fills = await page
    .locator('[data-sidebar-section-header], [data-sidebar-section-body]')
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
  expect(fills.length).toBeGreaterThan(7);
  expect(fills.every(transparent)).toBe(true);
  const tiles = page.locator('[data-sidebar-section-icon]');
  await expect(tiles).toHaveCount(7);
  const tileFills = await tiles.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
  expect(tileFills.some(transparent)).toBe(false);
  const branches = page.locator('[data-sidebar-section-header]').first();
  await expect(branches.getByText('6', { exact: true })).toBeVisible();
  const badgeFill = await branches.getByText('6', { exact: true }).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(transparent(badgeFill)).toBe(false);
});

test('the commit file list filters by kind of change from the summary tokens', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('feat(graph): virtualize commit rows').first().click();
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector.getByText('graphLayout.test.ts')).toBeVisible();
  const all = inspector.getByRole('button', { name: 'All', exact: true });
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await inspector.getByRole('button', { name: '1 added' }).click();
  await expect(inspector.getByText('graphLayout.test.ts')).toBeVisible();
  await expect(inspector.getByText('Architecture.md')).toBeHidden();
  await expect(inspector.getByText('1 of 5')).toBeVisible();
  await expect(all).toHaveAttribute('aria-pressed', 'false');
  await all.click();
  await expect(inspector.getByText('Architecture.md')).toBeVisible();
  await expect(inspector.getByText('1 of 5')).toBeHidden();
});

test('the All files view lists every file at a commit and opens an unchanged one read-only', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('feat(graph): virtualize commit rows').first().click();
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector.getByText('graphLayout.test.ts')).toBeVisible();
  await expect(inspector.getByText('Roadmap.md')).toHaveCount(0);

  await page.getByRole('button', { name: 'All files' }).click();
  await expect(inspector.getByText('5 changed')).toBeVisible();
  await expect(inspector.getByText('Roadmap.md')).toBeVisible();
  await expect(inspector.getByText('Architecture.md')).toBeVisible();
  await expect(inspector.getByText('DiffPanel.tsx')).toBeHidden();
  await inspector.getByRole('button', { name: /^diff/ }).click();
  await expect(inspector.getByText('DiffPanel.tsx')).toBeVisible();

  await inspector.getByText('Roadmap.md').click();
  const diff = page.locator('section[aria-label="Diff for docs/Roadmap.md"]');
  await expect(diff).toBeVisible();
  await expect(diff.getByText('unchanged', { exact: true })).toBeVisible();
  await expect(diff.getByText('import { render }')).toBeVisible();
  await expect(diff.getByText(/^@@/)).toHaveCount(0);

  await page.getByRole('button', { name: 'Folder tree' }).click();
  await expect(inspector.getByText('Roadmap.md')).toHaveCount(0);
  await expect(inspector.getByText('Architecture.md')).toBeVisible();
});

test('the All files view shows the whole working tree with changed files still actionable', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector.getByText('README.md')).toHaveCount(0);

  await page.getByRole('button', { name: 'All files' }).click();
  await expect(inspector.getByText('12 changed')).toBeVisible();
  await expect(inspector.getByText('README.md')).toBeVisible();
  await expect(inspector.getByLabel('Stage src/core/ipc.ts')).toBeVisible();
  await expect(inspector.getByLabel('Unstage src/features/graph/CommitGraph.tsx')).toBeVisible();
  await expect(inspector.getByText('DiffPanel.tsx')).toBeHidden();

  await inspector.getByText('README.md').click();
  const diff = page.locator('section[aria-label="Diff for README.md"]');
  await expect(diff.getByText('unchanged', { exact: true })).toBeVisible();
  await expect(diff.getByRole('button', { name: 'Stage file' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Flat file list' }).click();
  await expect(inspector.getByText('README.md')).toHaveCount(0);
  await expect(inspector.getByText(/^Changes/)).toBeVisible();
});

test('dragging a diff selection past the bottom edge keeps growing it and copies every line', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByText('palette-seed.sql').first().click();
  await expect(page.getByText('temple gold').first()).toBeVisible();

  const scroller = page.locator('section[aria-label^="Diff for"] div.overflow-y-auto');
  await scroller.evaluate((el) => {
    el.scrollTop = Math.max(0, el.scrollTop - 1500);
  });
  const box = await scroller.boundingBox();
  if (!box) throw new Error('diff scroller not laid out');
  const findStart = () =>
    scroller.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      const rows = [...el.querySelectorAll<HTMLElement>('[data-diff-row]')];
      const row = rows.find((r) => {
        const rect = r.getBoundingClientRect();
        return rect.top > bounds.top + 40 && rect.bottom < bounds.bottom - 140;
      });
      if (!row) return null;
      const rect = row.getBoundingClientRect();
      return { text: row.textContent ?? '', x: rect.left + 30, y: rect.top + rect.height / 2 };
    });
  await expect.poll(findStart).not.toBeNull();
  const start = await findStart();
  if (!start) throw new Error('no diff row to start from');

  const below = { x: start.x + 200, y: box.y + box.height + 30 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(below.x, below.y, { steps: 8 });
  for (let i = 0; i < 6; i += 1) {
    await page.waitForTimeout(100);
    await page.mouse.move(below.x + (i % 2), below.y + (i % 2));
  }
  await page.mouse.up();

  await expect.poll(() => page.evaluate(() => window.getSelection()?.type)).toBe('Range');
  await page.evaluate(() => {
    (window as unknown as { __copied: string | null }).__copied = null;
    document.addEventListener('copy', (e) => {
      (window as unknown as { __copied: string | null }).__copied = e.clipboardData?.getData('text/plain') ?? '';
    });
  });
  const copied = () => page.evaluate(() => (window as unknown as { __copied: string | null }).__copied);
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(copied).not.toBeNull();
  const selected = (await copied()) as string;
  const lines = selected.split('\n');
  expect(lines.length).toBeGreaterThanOrEqual(6);
  expect(start.text.endsWith(lines[0])).toBe(true);

  await scroller.evaluate((el) => {
    el.scrollTop = Math.max(0, el.scrollTop - 4000);
  });
  await expect.poll(() => page.evaluate(() => window.getSelection()?.type)).toBe('Range');
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(copied).toBe(selected);
});

test('the diff header reviews and explains a single file with AI', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const chip = page.locator('[data-ai-status]');
  await chip.click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('combobox').first().click();
  await page.getByRole('option', { name: /Installed AI CLI/ }).click();
  await settings.getByRole('button', { name: /Claude Code/ }).click();
  await expect(chip).toHaveText('Claude Code');
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();

  await page.getByText('ipc.ts', { exact: true }).first().click();
  const diff = page.locator('section[aria-label="Diff for src/core/ipc.ts"]');
  await expect(diff).toBeVisible();
  const aiButton = diff.getByRole('button', { name: 'AI actions' });
  await expect(aiButton).toBeEnabled();
  await aiButton.click();
  await page.getByRole('menuitem', { name: 'Review changes' }).click();
  const panel = diff.locator('[data-ai-result-panel]');
  await expect(panel).toHaveAttribute('data-ai-result-panel', 'busy');
  await expect(panel).toContainText('AI review');
  await expect(aiButton).toBeDisabled();
  await expect(panel).toHaveAttribute('data-ai-result-panel', 'done', { timeout: 10_000 });
  await expect(panel).toContainText('demo response');
  await expect(aiButton).toBeEnabled();

  await expect(diff.getByRole('button', { name: 'Copy AI review' })).toBeVisible();
  await diff.getByRole('button', { name: 'Fold the AI review' }).click();
  await expect(panel).toHaveAttribute('data-ai-folded', 'true');
  await expect(panel.locator('[data-ai-body]')).toHaveCount(0);
  await diff.getByRole('button', { name: 'Show the AI review' }).click();
  await expect(panel.locator('[data-ai-body]')).toContainText('demo response');
  await diff.getByRole('button', { name: 'Open AI review in full view' }).click();
  const fullView = page.getByRole('dialog');
  await expect(fullView).toContainText('demo response');
  await fullView.getByRole('button', { name: 'Done' }).click();
  await expect(fullView).toBeHidden();

  await page.keyboard.press('Escape');
  await expect(diff).toBeHidden();
  await page.getByText('ipc.ts', { exact: true }).first().click();
  await expect(diff).toBeVisible();
  await expect(diff.locator('[data-ai-result-panel]')).toHaveCount(0);

  await aiButton.click();
  await page.getByRole('menuitem', { name: 'Explain changes' }).click();
  await expect(diff.locator('[data-ai-result-panel]')).toContainText('AI explanation');
  await expect(diff.locator('[data-ai-result-panel]')).toHaveAttribute('data-ai-result-panel', 'done', { timeout: 10_000 });
  await diff.getByRole('button', { name: 'Dismiss AI explanation' }).click();
  await expect(diff.locator('[data-ai-result-panel]')).toHaveCount(0);
});

test('a commit can be reviewed with AI from the inspector', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const chip = page.locator('[data-ai-status]');
  await chip.click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('combobox').first().click();
  await page.getByRole('option', { name: /Installed AI CLI/ }).click();
  await settings.getByRole('button', { name: /Claude Code/ }).click();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();

  await page.getByText('feat(graph): virtualize commit rows').first().click();
  const inspector = page.locator('[aria-label="Commit files"]').locator('..');
  await expect(page.getByRole('button', { name: 'Review with AI' })).toBeVisible();
  await page.getByRole('button', { name: 'Review with AI' }).click();
  await expect(page.getByRole('button', { name: 'Stop reviewing' })).toBeVisible();
  const panel = inspector.locator('[data-ai-result-panel]');
  await expect(panel).toContainText('AI review');
  await expect(panel).toHaveAttribute('data-ai-result-panel', 'done', { timeout: 10_000 });
  await expect(panel).toContainText('demo response');
  await expect(page.getByRole('button', { name: 'Review with AI' })).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss AI review' }).click();
  await expect(panel).toHaveCount(0);
});

test('file history jumps between changes with N and P like the diff view', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('angkorgit-settings', JSON.stringify({ state: { reduceMotion: true }, version: 0 }));
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('palette-seed.sql').first().click();
  await page.locator('section[aria-label^="Diff for"]').getByRole('button', { name: 'File history' }).click();
  const history = page.locator('section[aria-label="History of src/data/palette-seed.sql"]');
  await expect(history).toBeVisible();
  await expect(history.getByRole('button', { name: 'Next change' })).toHaveCount(0);

  await history.locator('[data-working-copy-row]').click();
  await expect(history.getByRole('button', { name: 'Next change' })).toBeVisible();
  await expect(history.getByText('1 change', { exact: true })).toBeVisible();
  const scroller = history.locator('[data-history-diff-scroller]');
  const scrollTop = () => scroller.evaluate((el) => el.scrollTop);
  await expect.poll(() => scroller.evaluate((el) => el.scrollHeight > el.clientHeight * 3)).toBe(true);
  expect(await scrollTop()).toBe(0);

  await page.keyboard.press('n');
  await expect.poll(scrollTop).toBeGreaterThan(1000);
  const atChange = await scrollTop();

  await scroller.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect.poll(scrollTop).toBe(0);
  await page.keyboard.press('p');
  await expect.poll(scrollTop).toBe(atChange);

  await scroller.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect.poll(scrollTop).toBe(0);
  await history.getByRole('button', { name: 'Next change' }).click();
  await expect.poll(scrollTop).toBe(atChange);
});

test('ignore whitespace hides an indent-only change and turns staging off', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('indent.txt', { exact: true }).first().click();
  const diff = page.locator('section[aria-label="Diff for src/indent.txt"]');
  await expect(diff).toBeVisible();
  await expect(diff.getByText('+1', { exact: true })).toBeVisible();
  await expect(diff.getByRole('button', { name: 'Stage hunk' })).toBeVisible();

  await diff.getByRole('button', { name: 'View options' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Ignore whitespace' }).click();
  await expect(diff.getByText('+0', { exact: true })).toBeVisible();
  await expect(diff.getByText('Only whitespace changes found')).toBeVisible();
  await expect(diff.getByRole('button', { name: 'Stage hunk' })).toHaveCount(0);
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByRole('menu').getByText('not the patch git would apply')).toBeVisible();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Word diff' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemcheckbox', { name: 'Word diff' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Word diff' })).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.getByRole('menuitemcheckbox', { name: 'Word diff' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Word diff' })).toHaveAttribute('aria-checked', 'true');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.getByText('ipc.ts', { exact: true }).first().click();
  const token = page.locator('section[aria-label="Diff for src/core/ipc.ts"]');
  await expect(token.getByText('+22', { exact: true })).toBeVisible();
  await expect(token.getByRole('button', { name: 'Stage hunk' })).toHaveCount(0);
});

test('tabs switch with mod+digit and a custom chord assigned from the tab menu', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('option', { name: 'temple-ui' }).click();
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('ControlOrMeta+1');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ControlOrMeta+Shift+BracketRight');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ControlOrMeta+Shift+BracketRight');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');

  await tabs.nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Keyboard shortcut…' }).click();
  const capture = page.getByRole('textbox', { name: 'Shortcut keys' });
  await expect(capture).toBeFocused();
  const save = page.getByRole('button', { name: 'Save' });
  await page.keyboard.press('t');
  await expect(capture).toHaveAttribute('data-shortcut-problem', 'no_modifier');
  await expect(save).toBeDisabled();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(capture).toHaveAttribute('data-shortcut-problem', 'reserved');
  await expect(page.locator('[cmdk-input]')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+t');
  await expect(capture).not.toHaveAttribute('data-shortcut-problem');
  await save.click();
  await expect(tabs.nth(1).locator('[data-tab-shortcut]')).toHaveText(/^(⌃⇧T|Ctrl\+Shift\+T)$/);
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Shift+t');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ControlOrMeta+w');
  await expect(tabs).toHaveCount(1);
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('option', { name: 'temple-ui' }).click();
  await expect(tabs).toHaveCount(2);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Shortcuts', exact: true }).click();
  await expect(dialog.locator('[data-repo-shortcuts]')).toContainText('temple-ui');
  await dialog.getByRole('button', { name: 'Remove the shortcut for temple-ui' }).click();
  await expect(dialog.getByText('No repository shortcuts yet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tabs.nth(1).locator('[data-tab-shortcut]')).toHaveCount(0);
});

test('force push from the push menu asks first', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Push options' }).click();
  await page.getByRole('menuitem', { name: 'Force push' }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Force push?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/origin\/main will be replaced/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Push (force) done')).toHaveCount(0);
});

test('dragging a diff selection past the right edge pans the long lines and extends the selection', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByText('palette-seed.sql').first().click();
  await expect(page.getByText('temple gold').first()).toBeVisible();
  const diff = page.locator('section[aria-label^="Diff for"]');
  await diff.getByRole('button', { name: 'Inline diff', exact: true }).click();
  const pane = diff.locator('[data-diff-pane]').first();
  const layer = pane.locator('[data-diff-layer]');
  await expect(layer).toHaveAttribute('style', /translateX\(0px\)|translateX\(-0px\)/);
  const paneBox = (await pane.boundingBox())!;
  const scroller = diff.locator('div.overflow-y-auto');
  const start = await scroller.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const rows = Array.from(el.querySelectorAll<HTMLElement>('[data-diff-row]')).filter((row) => {
      const rect = row.getBoundingClientRect();
      return rect.top > box.top + 40 && rect.bottom < box.bottom - 40 && (row.textContent ?? '').length > 60;
    });
    const row = rows[0];
    if (!row) return null;
    const rect = row.getBoundingClientRect();
    return { x: rect.left + 20, y: rect.top + rect.height / 2 };
  });
  if (!start) throw new Error('no diff row to start from');

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 80, start.y, { steps: 4 });
  await page.mouse.move(paneBox.x + paneBox.width + 60, start.y, { steps: 4 });
  await expect
    .poll(() => layer.evaluate((el) => Math.abs(parseFloat(/translateX\((-?[\d.]+)px\)/.exec((el as HTMLElement).style.transform)?.[1] ?? '0'))))
    .toBeGreaterThan(60);
  const panned = await layer.evaluate((el) => Math.abs(parseFloat(/translateX\((-?[\d.]+)px\)/.exec((el as HTMLElement).style.transform)?.[1] ?? '0')));
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
  expect(selected.length).toBeGreaterThan(40);
  await page.mouse.move(start.x + 100, start.y, { steps: 2 });
  await page.waitForTimeout(120);
  expect(await layer.evaluate((el) => Math.abs(parseFloat(/translateX\((-?[\d.]+)px\)/.exec((el as HTMLElement).style.transform)?.[1] ?? '0')))).toBe(panned);
  await page.mouse.up();
  expect(await diff.getByLabel('Scroll diff horizontally').evaluate((el) => el.scrollLeft)).toBeGreaterThan(50);
});

test('long diff lines have a sticky horizontal scrollbar and support Shift+wheel', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByText('palette-seed.sql').first().click();
  await expect(page.getByText('temple gold').first()).toBeVisible();
  const diff = page.locator('section[aria-label^="Diff for"]');
  const scrollbar = diff.getByLabel('Scroll diff horizontally');
  const scroller = diff.locator('div.overflow-y-auto');

  for (const view of ['Inline diff', 'Side-by-side diff']) {
    await diff.getByRole('button', { name: view, exact: true }).click();
    await expect(scrollbar).toBeVisible();
    expect(await scrollbar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(100);
    const viewport = await scroller.boundingBox();
    const bar = await scrollbar.boundingBox();
    expect(bar!.y + bar!.height).toBeLessThanOrEqual(viewport!.y + viewport!.height + 1);
    expect(bar!.y).toBeGreaterThan(viewport!.y + viewport!.height - 20);

    await scrollbar.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => scrollbar.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    const offset = await scrollbar.evaluate((el) => el.scrollLeft);
    const vertical = await scroller.evaluate((el) => el.scrollTop);
    await diff.locator('[data-diff-pane]').first().evaluate((el) => {
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: 160, shiftKey: true, bubbles: true, cancelable: true }));
    });
    await expect.poll(() => scrollbar.evaluate((el) => el.scrollLeft)).toBeGreaterThan(offset);
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(vertical);
    const transforms = await diff.locator('[data-diff-layer]').evaluateAll((els) => els.map((el) => (el as HTMLElement).style.transform));
    expect(new Set(transforms).size).toBe(1);
    expect(transforms[0]).toMatch(/translateX\(-/);

    await scroller.evaluate((el) => { el.scrollTop = 0; });
    await expect(scrollbar).toBeVisible();
    const topBar = await scrollbar.boundingBox();
    expect(topBar!.y).toBeGreaterThan(viewport!.y + viewport!.height - 20);
  }

  await diff.getByRole('button', { name: 'View options', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Wrap long lines' }).click();
  await expect(scrollbar).toHaveCount(0);
});

test('a trackpad pan moves the long-line diff by the whole gesture without stepping back', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByText('palette-seed.sql').first().click();
  await expect(page.getByText('temple gold').first()).toBeVisible();
  const diff = page.locator('section[aria-label^="Diff for"]');
  await diff.getByRole('button', { name: 'Inline diff', exact: true }).click();
  await expect(diff.getByLabel('Scroll diff horizontally')).toBeVisible();

  const steps = await diff.locator('[data-diff-pane]').first().evaluate(async (pane) => {
    const layer = pane.querySelector('[data-diff-layer]') as HTMLElement;
    const read = () => Math.abs(parseFloat(/translateX\((-?[\d.]+)px\)/.exec(layer.style.transform)?.[1] ?? '0'));
    const positions: number[] = [];
    for (let i = 0; i < 30; i++) {
      pane.dispatchEvent(new WheelEvent('wheel', { deltaX: 2.4, deltaY: 0.3, bubbles: true, cancelable: true }));
      await new Promise((resolve) => requestAnimationFrame(resolve));
      positions.push(read());
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    positions.push(read());
    return positions.map((value, index) => value - (positions[index - 1] ?? 0));
  });
  expect(steps.filter((step) => step < 0)).toEqual([]);
  expect(steps.reduce((sum, step) => sum + step, 0)).toBeCloseTo(72, 0);
  const engine = diff.getByLabel('Scroll diff horizontally');
  await expect.poll(() => engine.evaluate((el) => el.scrollLeft)).toBeGreaterThan(70);

  const bar = diff.locator('[data-diff-scrollbar]');
  const thumb = diff.locator('[data-diff-scrollbar-thumb]');
  await expect(thumb).toBeVisible();
  const before = await thumb.boundingBox();
  await page.mouse.move(before!.x + before!.width / 2, before!.y + before!.height / 2);
  await page.mouse.down();
  await page.mouse.move(before!.x + before!.width / 2 + 60, before!.y + before!.height / 2, { steps: 6 });
  await page.mouse.up();
  const dragged = await engine.evaluate((el) => el.scrollLeft);
  expect(dragged).toBeGreaterThan(80);
  expect((await thumb.boundingBox())!.x).toBeGreaterThan(before!.x + 20);
  await expect.poll(() => diff.locator('[data-diff-layer]').first().evaluate((el) => (el as HTMLElement).style.transform)).toBe(`translateX(-${dragged}px)`);

  await expect(bar).toBeVisible();
  const moved = await thumb.boundingBox();
  await page.mouse.click(moved!.x - 8, moved!.y + moved!.height / 2);
  await expect.poll(() => engine.evaluate((el) => el.scrollLeft)).toBe(0);
  await expect.poll(() => diff.locator('[data-diff-layer]').first().evaluate((el) => (el as HTMLElement).style.transform)).toBe('translateX(0px)');
});

test('the code diff opened from a selected commit scrolls horizontally in both views', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByText('feat(graph): virtualize commit rows').first().click();
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await inspector.getByText('CommitGraph.tsx', { exact: true }).click();
  const diff = page.locator('section[aria-label="Diff for src/features/graph/CommitGraph.tsx"]');
  await expect(inspector.getByRole('heading', { name: 'feat(graph): virtualize commit rows', exact: true })).toBeVisible();
  await expect(diff.getByRole('button', { name: 'Stage file', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 800, height: 900 });
  const scrollbar = diff.getByLabel('Scroll diff horizontally');

  for (const view of ['Inline diff', 'Side-by-side diff']) {
    await diff.getByRole('button', { name: view, exact: true }).click();
    await expect(scrollbar).toBeVisible();
    expect(await scrollbar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(100);
    await scrollbar.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => scrollbar.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    const offset = await scrollbar.evaluate((el) => el.scrollLeft);
    await diff.locator('[data-diff-pane]').first().evaluate((el) => {
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: 160, shiftKey: true, bubbles: true, cancelable: true }));
    });
    await expect.poll(() => scrollbar.evaluate((el) => el.scrollLeft)).toBeGreaterThan(offset);
    const transforms = await diff.locator('[data-diff-layer]').evaluateAll((els) => els.map((el) => (el as HTMLElement).style.transform));
    expect(new Set(transforms).size).toBe(1);
    expect(transforms[0]).toMatch(/translateX\(-/);
  }
});

test('repositories can be grouped on the welcome page and a group opens as tabs', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-group-header]')).toHaveCount(0);

  const temple = page.locator('[data-recent-row="/Users/demo/projects/temple-ui"]');
  await temple.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add to group' }).hover();
  await page.getByRole('menuitem', { name: 'New group…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'New group' })).toBeVisible();
  const name = dialog.getByLabel('Name');
  await expect(name).toBeFocused();
  const create = dialog.getByRole('button', { name: 'Create group' });
  await expect(create).toBeDisabled();
  await name.fill('Frontend');
  await dialog.getByRole('radio', { name: 'Teal' }).click();
  await create.click();
  await expect(dialog).toBeHidden();

  const frontend = page.locator('[data-group-header]', { hasText: 'Frontend' });
  await expect(frontend).toBeVisible();
  await expect(frontend.getByText('1', { exact: true })).toBeVisible();
  await frontend.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Fetch all', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Fetch all — Frontend' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeEnabled();
  await expect(dialog.locator('[data-group-update-results]')).toContainText('temple-ui');
  await expect(dialog).toContainText('0 skipped · 0 failed');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await frontend.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Pull all (fast-forward only)', exact: true }).locator('svg')).toHaveClass(/lucide-arrow-down-to-line/);
  await page.getByRole('menuitem', { name: 'Pull all (fast-forward only)', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Pull all (fast-forward only) — Frontend' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeEnabled();
  await expect(dialog).toContainText('Up to date');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();

  const other = page.locator('[data-group-header]', { hasText: 'Other' });
  await expect(other.getByText('3', { exact: true })).toBeVisible();

  const angkor = page.locator('[data-recent-row="/Users/demo/projects/angkorgit"]');
  await angkor.dragTo(frontend);
  await expect(frontend.getByText('2', { exact: true })).toBeVisible();
  await expect(other.getByText('2', { exact: true })).toBeVisible();

  const billing = page.locator('[data-recent-row="/Users/demo/work/billing-service"]');
  await billing.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add to group' }).hover();
  await page.getByRole('menuitem', { name: 'New group…' }).click();
  await dialog.getByLabel('Name').fill('frontend');
  await expect(dialog.getByText('A group with this name already exists')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Create group' })).toBeDisabled();
  await dialog.getByLabel('Name').fill('Backend');
  await dialog.getByLabel('Name').press('Enter');
  await expect(dialog).toBeHidden();
  const backend = page.locator('[data-group-header]', { hasText: 'Backend' });
  await expect(backend.getByText('1', { exact: true })).toBeVisible();
  const headers = page.locator('[data-group-header]');
  await expect(headers.nth(0)).toContainText('Frontend');
  await backend.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Move down' })).toBeDisabled();
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  await expect(headers.nth(0)).toContainText('Backend');
  await backend.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
  await page.getByRole('menuitem', { name: 'Move down' }).click();
  await expect(headers.nth(0)).toContainText('Frontend');
  await backend.dragTo(frontend, { targetPosition: { x: 200, y: 3 } });
  await expect(headers.nth(0)).toContainText('Backend');
  await frontend.dragTo(backend, { targetPosition: { x: 200, y: 3 } });
  await expect(headers.nth(0)).toContainText('Frontend');

  await backend.getByRole('button', { name: 'Backend', exact: true }).click();
  await expect(billing).toBeHidden();
  await backend.getByRole('button', { name: 'Backend', exact: true }).click();
  await expect(billing).toBeVisible();

  await page.getByLabel('Search recent repositories').fill('front');
  await expect(page.locator('[data-group-header]')).toHaveCount(0);
  await expect(page.locator('[data-recent-row]')).toHaveCount(2);
  await page.getByLabel('Search recent repositories').fill('');
  await expect(page.locator('[data-group-header]')).toHaveCount(3);

  await frontend.hover();
  await frontend.getByRole('button', { name: 'Frontend group actions' }).click();
  await page.getByRole('menuitem', { name: 'Open all in tabs' }).click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.nth(0)).toHaveAttribute('title', /· Frontend/);

  await tabs.nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to group' }).hover();
  await page.getByRole('menuitem', { name: 'Backend' }).click();
  await expect(tabs.nth(1)).toHaveAttribute('title', /· Backend/);
  const clusters = page.locator('[data-tab-cluster]');
  await expect(clusters).toHaveCount(2);
  await expect(clusters.nth(0)).toContainText('angkorgit');
  await expect(clusters.nth(1)).toContainText('temple-ui');
  const frontendChip = clusters.nth(0).locator('[data-tab-group]');
  const backendChip = clusters.nth(1).locator('[data-tab-group]');
  await expect(frontendChip).toHaveText('Frontend');
  await backendChip.click();
  await expect(tabs).toHaveCount(1);
  await expect(backendChip).toHaveText('Backend1');
  await frontendChip.click();
  await expect(tabs).toHaveCount(1);
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ControlOrMeta+2');
  await expect(page.locator('[data-tab-path="/Users/demo/projects/temple-ui"]')).toHaveAttribute('aria-selected', 'true');
  await expect(tabs).toHaveCount(1);
  await frontendChip.click();
  await backendChip.click();
  await expect(tabs).toHaveCount(2);
  await expect(page.locator('[data-tab-separator]')).toHaveCount(0);
  await expect(page.locator('[data-tab-overflow]')).toHaveCount(0);
  await backendChip.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Close its tabs' })).toContainText('1');
  await page.getByRole('menuitem', { name: 'Collapse other groups' }).click();
  await expect(frontendChip).toHaveText('Frontend1');
  await expect(tabs).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+1');
  await expect(tabs).toHaveCount(1);
  await expect(page.locator('[data-tab-path="/Users/demo/projects/angkorgit"]')).toHaveAttribute('aria-selected', 'true');
  await frontendChip.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Expand all groups' }).click();
  await expect(tabs).toHaveCount(2);
  await backendChip.dragTo(clusters.nth(0), { targetPosition: { x: 4, y: 20 } });
  await expect(clusters.nth(0)).toContainText('Backend');
  await expect(clusters.nth(1)).toContainText('Frontend');
  await expect(tabs.nth(0)).toHaveAttribute('title', /temple-ui/);
  await page.keyboard.press('ControlOrMeta+1');
  await expect(page.locator('[data-tab-path="/Users/demo/projects/temple-ui"]')).toHaveAttribute('aria-selected', 'true');
  await page.locator('[data-tab-cluster]').nth(1).locator('[data-tab-group]').dragTo(clusters.nth(0), { targetPosition: { x: 4, y: 20 } });
  await expect(clusters.nth(0)).toContainText('Frontend');
  await page.keyboard.press('ControlOrMeta+1');
  await expect(page.locator('[data-tab-path="/Users/demo/projects/angkorgit"]')).toHaveAttribute('aria-selected', 'true');
  await page.setViewportSize({ width: 300, height: 900 });
  const overflow = page.locator('[data-tab-overflow]');
  await expect(overflow).toBeVisible();
  await overflow.click();
  const overflowMenu = page.getByRole('menu');
  await expect(overflowMenu.getByText('Frontend', { exact: true })).toBeVisible();
  await overflowMenu.getByRole('menuitem', { name: 'temple-ui' }).click();
  await expect(page.locator('[data-tab-path="/Users/demo/projects/temple-ui"]')).toHaveAttribute('aria-selected', 'true');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(overflow).toHaveCount(0);

  await page.getByRole('button', { name: 'Switch repository' }).click();
  const menu = page.getByRole('menu');
  await expect(menu.locator('[data-switcher-group="Frontend"]')).toContainText('angkorgit');
  await expect(menu.locator('[data-switcher-group="Backend"]')).toContainText('temple-ui');
  await expect(menu.locator('[data-switcher-group="Other"]')).toContainText('api-gateway');
  await page.keyboard.press('Escape');

  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('[cmdk-input]').fill('backend');
  await expect(page.getByRole('option', { name: /Open all in Backend/ })).toContainText('2 repositories');
  await page.getByRole('option', { name: /Close all in Backend/ }).click();
  await expect(tabs).toHaveCount(1);
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible();

  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(page.getByText('Recent repositories')).toBeVisible();
  await frontend.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Ungroup…' }).click();
  await expect(page.getByRole('heading', { name: 'Ungroup “Frontend”?' })).toBeVisible();
  await page.getByRole('button', { name: 'Ungroup', exact: true }).click();
  await expect(frontend).toBeHidden();
  await expect(page.locator('[data-recent-row="/Users/demo/projects/angkorgit"]')).toBeVisible();
  await expect(backend.getByText('2', { exact: true })).toBeVisible();
});

test('settings filters cards, lands on the first hit and clears before closing', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ControlOrMeta+,');
  const dialog = page.getByRole('dialog');
  const filter = dialog.getByRole('textbox', { name: 'Filter settings', exact: true });
  await expect(filter).toBeFocused();
  await expect(filter).toHaveAttribute('spellcheck', 'false');
  await filter.fill('ssh agent');
  await expect(dialog.locator('[data-settings-card]')).toHaveCount(1);
  await expect(dialog.getByRole('heading', { name: 'SSH', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Appearance', exact: true })).toBeHidden();
  await filter.press('Enter');
  await expect(dialog.locator('[data-settings-card="ssh"]')).toHaveClass(/animate-locate/);
  await expect(dialog.locator('[data-settings-card="ssh"]')).not.toHaveClass(/animate-locate/);
  await filter.press('Enter');
  await expect(dialog.locator('[data-settings-card="ssh"]')).toHaveClass(/animate-locate/);
  await filter.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(filter).toHaveValue('');
  await filter.fill('cli');
  await dialog.getByRole('button', { name: 'AI Assistant', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Provider', exact: true })).toBeVisible();
  await filter.press('Enter');
  await expect(dialog.locator('[data-settings-card="cli"]')).toHaveClass(/animate-locate/);
  await filter.fill('profiles');
  await dialog.getByRole('button', { name: 'New profile', exact: true }).click();
  const profileLabel = dialog.getByPlaceholder('Work', { exact: true });
  await profileLabel.fill('Draft profile');
  await profileLabel.press('Escape');
  await expect(filter).toHaveValue('');
  await expect(profileLabel).toBeFocused();
  await expect(profileLabel).toHaveValue('Draft profile');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await filter.fill('authentication');
  await expect(dialog.locator('[data-settings-card]')).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Authentication', exact: true }).click();
  await dialog.getByRole('button', { name: 'Add account', exact: true }).click();
  const token = dialog.getByPlaceholder('Paste the token');
  await token.fill('draft-token');
  await token.press('Escape');
  await expect(filter).toHaveValue('');
  await expect(token).toBeFocused();
  await expect(token).toHaveValue('draft-token');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await filter.fill('no-such-setting');
  await expect(dialog.getByText('No matching settings', { exact: true })).toBeVisible();
  await expect(dialog.locator('[data-settings-card]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+,');
  await expect(filter).toBeFocused();
  await expect(filter).toHaveValue('');
  await filter.press('Escape');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Type a command or branch name…').fill('Settings');
  await page.getByRole('option', { name: /Settings/ }).click();
  await expect(filter).toBeFocused();
  await filter.press('Escape');
  await page.locator('[data-ai-status]').click();
  await expect(dialog.getByRole('heading', { name: 'AI Assistant', exact: true })).toBeVisible();
  await expect(filter).toBeFocused();
});

test('folder rows in the working copy tree stage and unstage everything inside them', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.evaluate(async () => {
    const { ipc } = await import('/src/core/ipc.ts');
    const calls = ((window as unknown as { __stageCalls: unknown[] }).__stageCalls = [] as unknown[]);
    ipc.stageFiles = async (_path, files) => void calls.push(['stage', files]);
    ipc.unstageFiles = async (_path, files) => void calls.push(['unstage', files]);
  });
  await page.getByRole('button', { name: 'Folder tree' }).click();
  const srcFolder = page.locator('[data-tree-folder="src"]').first();
  await expect(srcFolder).toBeVisible();
  const stageSrc = page.getByRole('checkbox', { name: 'Stage every change in src', exact: true });
  await expect(stageSrc).toHaveAttribute('data-state', 'unchecked');
  await stageSrc.click();
  await expect(srcFolder).toBeVisible();
  const unstageSrc = page.getByRole('checkbox', { name: 'Unstage every change in src/features/graph', exact: true });
  await expect(unstageSrc).toHaveAttribute('data-state', 'checked');
  await unstageSrc.click();
  const calls = await page.evaluate(() => (window as unknown as { __stageCalls: unknown[] }).__stageCalls);
  expect(calls).toEqual([
    ['stage', ['src/indent.txt', 'src/core/ipc.ts', 'src/data/palette-seed.sql', 'src/features/repository/components/working-copy/deeply/nested/WorkingCopyFileListItemContainerFactory.tsx']],
    ['unstage', ['src/features/graph/CommitGraph.tsx']],
  ]);
  await srcFolder.getByRole('button', { name: 'Collapse src', exact: true }).click();
  await expect(page.getByText('ipc.ts', { exact: true })).toHaveCount(0);
  await srcFolder.getByRole('button', { name: 'Expand src', exact: true }).click();
  await expect(page.getByText('ipc.ts', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'All files' }).click();
  await expect(page.getByRole('checkbox', { name: 'Stage every change in src', exact: true })).toHaveAttribute('data-state', 'indeterminate');
});

test('stepping through changes marks the active one and counts it in the header', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.getByText('CommitGraph.tsx', { exact: true }).first().click();
  const diff = page.locator('section[aria-label="Diff for src/features/graph/CommitGraph.tsx"]');
  await expect(diff).toBeVisible();
  const count = diff.locator('[data-change-count]');
  await expect(count).toHaveText(/^1 of \d+ changes$/);
  const total = Number((await count.textContent())!.match(/of (\d+)/)![1]);
  expect(total).toBeGreaterThan(2);
  const activeRows = () => diff.locator('[data-change-active]');
  await expect(activeRows().first()).toBeVisible();
  const firstTop = await activeRows().first().boundingBox();
  await page.keyboard.press('n');
  await expect(count).toHaveText(`2 of ${total} changes`);
  await expect(activeRows().first()).toBeVisible();
  const secondTop = await activeRows().first().boundingBox();
  expect(secondTop!.y).not.toBe(firstTop!.y);
  await diff.getByRole('button', { name: 'Next change' }).click();
  await expect(count).toHaveText(`3 of ${total} changes`);
  await page.keyboard.press('p');
  await expect(count).toHaveText(`2 of ${total} changes`);
  await diff.getByRole('button', { name: 'Side-by-side diff' }).click();
  await expect(count).toHaveText(/^\d+ changes$/);
  await expect(activeRows()).toHaveCount(0);
  await page.keyboard.press('n');
  await expect(count).toHaveText(/^\d+ of \d+ changes$/);
  await expect(activeRows().first()).toBeVisible();
  await diff.getByRole('button', { name: 'View options' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Wrap long lines' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await expect(count).toHaveText(/^\d+ of \d+ changes$/);
  await expect(activeRows().first()).toBeVisible();
});


test('a failing post-merge hook warns on its group pull row and Pull all without hooks skips it', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-post-hooks', 'fail'));
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.evaluate(async () => {
    const [{ useSettings }, { useRepo }] = await Promise.all([
      import('/src/features/settings/store.ts'), import('/src/features/repository/store.ts'),
    ]);
    const repos = ['api', 'web'].map((name) => ({ path: `/projects/${name}`, name, lastOpenedAt: 0 }));
    useRepo.setState({ recents: repos });
    useSettings.getState().addRepoGroup('Services', 0, repos.map((r) => r.path));
  });
  const header = page.locator('[data-group-header]', { hasText: 'Services' });
  await header.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pull all (fast-forward only)', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeEnabled({ timeout: 10_000 });
  await expect(dialog.getByRole('status')).toContainText('2 updated');
  await expect(dialog.getByRole('status')).toContainText('2 hook warnings');
  const warning = dialog.locator('[data-group-hook-warning="post-merge"]').first();
  await expect(warning).toContainText('The post-merge hook failed (exit code 1). Git ignores its exit code, so the pull stands.');
  await expect(warning.locator('[data-hook-output]')).toBeHidden();
  await warning.getByText('Hook output').click();
  await expect(warning.locator('[data-hook-output]')).toContainText('npm ERR! network request to registry.npmjs.org failed');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();

  await header.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pull all without hooks', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Pull all without hooks (fast-forward only) — Services' })).toBeVisible();
  await expect(dialog).toContainText('The post-merge hooks do not run.');
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeEnabled({ timeout: 10_000 });
  await expect(dialog.getByRole('status')).toContainText('2 updated');
  await expect(dialog.getByRole('status')).not.toContainText('hook warning');
  await expect(dialog.locator('[data-group-hook-warning]')).toHaveCount(0);
});

test('group pull waits for the cancellation receipt after the last pull returns', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.evaluate(async () => {
    const [{ ipc }, { useSettings }, { useRepo }] = await Promise.all([
      import('/src/core/ipc.ts'), import('/src/features/settings/store.ts'), import('/src/features/repository/store.ts'),
    ]);
    const repo = { path: '/projects/api', name: 'api', lastOpenedAt: 0 };
    useRepo.setState({ recents: [repo] });
    useSettings.getState().addRepoGroup('Services', 0, [repo.path]);
    const tracker = window as unknown as { finishPull: () => void; finishCancel: () => void };
    const result = {
      status: 'ok', message: 'Fast-forwarded main', changes: [{ name: 'main', oldOid: '1234567', newOid: 'abcdef0', commits: 1 }],
    };
    ipc.groupUpdate = () => new Promise((resolve) => { tracker.finishPull = () => resolve(result); });
    ipc.groupCancel = () => new Promise((resolve) => {
      tracker.finishCancel = () => resolve([{ path: repo.path, result: { ...result, hookWarnings: [{
        hook: 'post-merge', status: null, timedOut: true, message: 'Background processes were stopped.', output: '',
      }] } }]);
    });
  });
  await page.locator('[data-group-header]', { hasText: 'Services' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pull all (fast-forward only)', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await page.waitForFunction(() => typeof (window as unknown as { finishPull?: unknown }).finishPull === 'function');
  await dialog.getByRole('button', { name: 'Cancel run' }).click();
  await page.evaluate(() => (window as unknown as { finishPull: () => void }).finishPull());
  await expect(dialog.getByText('Fast-forwarded main')).toBeVisible();
  await expect(dialog.getByRole('status')).toContainText('Cancelling…');
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeDisabled();

  await page.evaluate(() => (window as unknown as { finishCancel: () => void }).finishCancel());
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeEnabled();
  await expect(dialog.getByRole('status')).toContainText('1 hook warning');
  await expect(dialog.getByText('Background processes were stopped. The pull stands.')).toBeVisible();
});

test('group pull summary shows moved refs, skips, failures and unchanged repositories', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.evaluate(async () => {
    const [{ ipc }, { useSettings }, { useRepo }] = await Promise.all([
      import('/src/core/ipc.ts'), import('/src/features/settings/store.ts'), import('/src/features/repository/store.ts'),
    ]);
    const repos = ['updated', 'skipped', 'failed', 'current'].map((name) => ({ path: `/projects/${name}`, name, lastOpenedAt: 0 }));
    useRepo.setState({ recents: repos });
    useSettings.getState().addRepoGroup('Projects', 0, repos.map((r) => r.path));
    ipc.groupUpdate = async (path, pull) => {
      if (!pull) throw new Error('Expected fast-forward pull');
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (path.endsWith('/failed')) throw { message: 'Authentication failed' };
      if (path.endsWith('/skipped')) return { status: 'skipped', message: 'main has diverged; fast-forward unavailable', changes: [] };
      if (path.endsWith('/current')) return { status: 'up_to_date', message: 'main is already up to date', changes: [] };
      return { status: 'ok', message: 'Fast-forwarded main by 2 commits', changes: [{ name: 'main', oldOid: '1234567890', newOid: 'abcdef0123', commits: 2 }] };
    };
  });
  await page.locator('[data-group-header]', { hasText: 'Projects' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Pull all (fast-forward only)', exact: true }).locator('svg')).toHaveClass(/lucide-arrow-down-to-line/);
  await page.getByRole('menuitem', { name: 'Pull all (fast-forward only)', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeEnabled();
  await expect(dialog.getByRole('status')).toContainText('1 updated · 1 up to date · 1 skipped · 1 failed');
  await expect(dialog).toContainText('main: 1234567 → abcdef0 (2 commits)');
  await expect(dialog).toContainText('main has diverged');
  await expect(dialog).toContainText('Authentication failed');
  await expect(dialog).toContainText('main is already up to date');
  await expect(dialog.getByText('Updated', { exact: true })).toHaveClass(/text-success/);
  await expect(dialog.getByText('Failed', { exact: true })).toHaveClass(/text-danger/);
  await expect(dialog).toContainText('preserving unrelated local changes');
  expect(await dialog.locator('[data-group-update-row]').first().evaluate((row) => getComputedStyle(row).borderTopWidth)).toBe('0px');
  expect(await dialog.getByRole('status').evaluate((status) => getComputedStyle(status).whiteSpace)).toBe('nowrap');
  await page.screenshot({ path: '/tmp/angkorgit-group-summary.png' });
  await page.evaluate(async () => {
    const { useSettings } = await import('/src/features/settings/store.ts');
    useSettings.getState().setTheme('light');
  });
  await expect(page.locator('html')).toHaveClass(/light/);
  await page.screenshot({ path: '/tmp/angkorgit-group-summary-light.png' });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();
});


test('group fetch classifies partial failures once and cancellation releases a hanging run', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.evaluate(async () => {
    const [{ ipc }, { useSettings }, { useRepo }] = await Promise.all([
      import('/src/core/ipc.ts'), import('/src/features/settings/store.ts'), import('/src/features/repository/store.ts'),
    ]);
    const repos = ['unchanged', 'partial', 'slow', 'remaining'].map((name) => ({ path: `/projects/${name}`, name, lastOpenedAt: 0 }));
    useRepo.setState({ recents: repos });
    useSettings.getState().addRepoGroup('Projects', 0, repos.map((r) => r.path));
    const tracker = window as unknown as { __groupCalls: string[]; __finishGroup: () => void };
    tracker.__groupCalls = [];
    ipc.groupUpdate = async (path) => {
      tracker.__groupCalls.push(path);
      if (path.endsWith('/unchanged')) return { status: 'ok', message: 'Fetched origin without ref changes', changes: [] };
      if (path.endsWith('/partial')) return {
        status: 'partial', message: 'origin fetched; backup authentication failed',
        changes: [{ name: 'origin/main', oldOid: '1234567890', newOid: 'abcdef0123', commits: 2 }],
      };
      return new Promise((resolve) => { tracker.__finishGroup = () => resolve({ status: 'cancelled', message: 'Cancelled', changes: [] }); });
    };
  });
  await page.locator('[data-group-header]', { hasText: 'Projects' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Fetch all', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Partial');
  await expect(dialog.getByText('Unchanged', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('status')).toContainText('0 updated · 1 unchanged · 0 skipped · 0 failed · 1 partial');
  await dialog.getByRole('button', { name: 'Cancel run', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeEnabled();
  await expect(dialog.getByRole('status')).toContainText('1 partial · 2 cancelled');
  await page.screenshot({ path: '/tmp/angkorgit-group-cancel-summary.png' });
  await page.evaluate(async () => {
    const { useRepo } = await import('/src/features/repository/store.ts');
    if (useRepo.getState().busy !== null) throw new Error('Cancellation kept the app busy');
    const tracker = window as unknown as { __groupCalls: string[] };
    if (tracker.__groupCalls.join(',') !== '/projects/unchanged,/projects/partial,/projects/slow') throw new Error('Started a repository after cancellation');
  });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.evaluate(() => (window as unknown as { __finishGroup: () => void }).__finishGroup());
  await expect(dialog).toBeHidden();
  await page.locator('[data-group-header]', { hasText: 'Projects' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Fetch all', exact: true })).toBeEnabled();
});


test('cancel counts a completed checkout and ignores a delayed inactive-run error', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  await page.evaluate(async () => {
    const [{ ipc }, { useSettings }, { useRepo }] = await Promise.all([
      import('/src/core/ipc.ts'), import('/src/features/settings/store.ts'), import('/src/features/repository/store.ts'),
    ]);
    const repos = ['updated', 'queued'].map((name) => ({ name, path: `/projects/${name}`, lastOpenedAt: 0 }));
    useRepo.setState({ recents: repos });
    useSettings.getState().addRepoGroup('Projects', 0, repos.map((r) => r.path));
    const tracker = window as unknown as { __rejectLateGroup: () => void; __groupCalls: number };
    tracker.__groupCalls = 0;
    ipc.groupUpdate = async () => {
      tracker.__groupCalls++;
      return new Promise((_, reject) => { tracker.__rejectLateGroup = () => reject({ message: 'Group update is no longer active' }); });
    };
    ipc.groupCancel = async () => [{ path: repos[0].path, result: {
      status: 'ok', message: 'Fast-forwarded main', changes: [{ name: 'main', oldOid: '1234567', newOid: 'abcdef0', commits: 1 }],
    } }];
  });
  await page.locator('[data-group-header]', { hasText: 'Projects' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pull all (fast-forward only)', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Cancel run', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeEnabled();
  await expect(dialog.getByRole('status')).toContainText('1 updated · 0 up to date · 0 skipped · 0 failed · 1 cancelled');
  await expect(dialog.getByText('Updated', { exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const tracker = window as unknown as { __rejectLateGroup: () => void; __groupCalls: number };
    if (tracker.__groupCalls !== 1) throw new Error('Queued repository started');
    tracker.__rejectLateGroup();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  await expect(dialog.getByText('Updated', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Group update is no longer active', { exact: true })).toBeHidden();
  await expect(dialog.getByRole('status')).toContainText('1 updated · 0 up to date · 0 skipped · 0 failed · 1 cancelled');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
});

test('tabs shrink to share a narrow window like browser tabs and scroll only past their minimum', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    const names = ['tycho', 'kirby', 'picasso', 'core.api', 'coloris', 'monika', 'crosspromotionmodule', 'promodia', 'schedudia', 'eyebreak', 'angkorgit'];
    localStorage.setItem(
      'angkorgit-ui',
      JSON.stringify({ state: { repoTabs: names.map((name) => `/Users/demo/projects/${name}`), worktreeTabs: [] }, version: 0 }),
    );
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const strip = page.locator('[data-tab-strip]');
  const tabs = page.getByRole('tab');
  const longTab = page.locator('[data-tab-path="/Users/demo/projects/crosspromotionmodule"]');
  await expect(tabs).toHaveCount(11);
  await expect(strip).toHaveAttribute('data-tab-strip', 'full');
  await expect(page.getByRole('button', { name: 'Close tycho' })).toBeVisible();
  const wide = (await longTab.boundingBox())!;
  await page.setViewportSize({ width: 820, height: 900 });
  await expect(strip).toHaveAttribute('data-tab-strip', 'compact');
  await expect(page.locator('[data-tab-overflow]')).toHaveCount(0);
  const narrow = (await longTab.boundingBox())!;
  expect(narrow.width).toBeLessThan(wide.width - 40);
  const bar = (await strip.boundingBox())!;
  for (let i = 0; i < 11; i++) {
    const box = (await tabs.nth(i).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width + 1);
  }
  await expect(page.getByRole('button', { name: 'Close tycho' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Close angkorgit' })).toBeVisible();
  await page.setViewportSize({ width: 480, height: 900 });
  await expect(page.locator('[data-tab-overflow]')).toBeVisible();
  expect((await longTab.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(strip).toHaveAttribute('data-tab-strip', 'full');
  await expect(page.getByRole('button', { name: 'Close tycho' })).toBeVisible();
  expect(Math.abs((await longTab.boundingBox())!.width - wide.width)).toBeLessThan(2);
});

test('a short tab name keeps its letters next to a shortcut pill while the strip squeezes', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    const names = ['campaignrouting', 'gatewayservice', 'ledgerreports', 'notificationhub', 'pricingengine', 'zed', 'schedulerworker', 'inventorysync', 'auditlogviewer', 'checkoutflow', 'angkorgit'];
    const paths = names.map((name) => `/Users/demo/projects/${name}`);
    localStorage.setItem('angkorgit-ui', JSON.stringify({ state: { repoTabs: paths, worktreeTabs: [] }, version: 0 }));
    localStorage.setItem(
      'angkorgit-settings',
      JSON.stringify({ state: { repoShortcuts: { '/Users/demo/projects/zed': 'shift+meta+y', '/Users/demo/projects/inventorysync': 'shift+meta+i' } }, version: 0 }),
    );
  });
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-tab-strip]')).toHaveAttribute('data-tab-strip', 'full');
  const zed = page.locator('[data-tab-path="/Users/demo/projects/zed"]');
  await expect(zed.locator('[data-tab-shortcut]')).toBeVisible();
  const name = zed.locator('span').first();
  const fits = await name.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.getBoundingClientRect().width >= 18);
  expect(fits).toBe(true);
  for (const path of ['campaignrouting', 'inventorysync']) {
    const label = page.locator(`[data-tab-path="/Users/demo/projects/${path}"] span`).first();
    expect((await label.boundingBox())!.width).toBeGreaterThanOrEqual(24);
  }
});

test("what's new opens from the welcome footer and the status bar and its unread dot clears once seen", async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Recent repositories')).toBeVisible({ timeout: 10_000 });
  const footerLink = page.getByRole('button', { name: "What's new" });
  await expect(footerLink).toHaveAttribute('data-whats-new-unseen', 'true');
  await footerLink.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: "What's new" })).toBeVisible();
  await expect(dialog.locator('[data-whats-new-release]').first()).toHaveAttribute('data-whats-new-release', /^\d+\.\d+\.\d+$/);
  await expect(dialog.locator('[data-whats-new-release="0.23.0"]')).toContainText('Filter settings by title or keyword.');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(footerLink).toHaveAttribute('data-whats-new-unseen', 'false');
  await page.reload();
  await expect(page.getByRole('button', { name: "What's new" })).toHaveAttribute('data-whats-new-unseen', 'false');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const bell = page.locator('[data-whats-new]');
  await expect(bell).toHaveAttribute('data-whats-new-unseen', 'false');
  await bell.click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: "What's new" })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('pull warns before a conflicting pull and before one that would stop at local edits', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('angkorgit-demo-pull-preview') === null) localStorage.setItem('angkorgit-demo-pull-preview', 'conflicts');
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });

  const pull = page.getByRole('button', { name: /^Pull/ }).first();
  await expect(page.locator('[data-pull-warning="conflicts"]')).toBeVisible();
  await pull.hover();
  await expect(page.getByText('Pulling will conflict in 2 files: GraphRow.tsx, layout.ts')).toBeVisible();

  await pull.click();
  const check = page.locator('[data-pull-check="conflicts"]');
  await expect(check.getByText('This pull will conflict')).toBeVisible();
  await expect(check.locator('[data-pull-check-file]')).toHaveCount(2);
  await check.getByRole('button', { name: 'Cancel' }).click();
  await expect(check).toBeHidden();

  await pull.click();
  await page.locator('[data-pull-check="conflicts"]').getByRole('button', { name: 'Pull and resolve' }).click();
  await expect(page.getByText('Already up to date (demo)')).toBeVisible();

  await page.evaluate(() => localStorage.setItem('angkorgit-demo-pull-preview', 'local'));
  await page.reload();
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.locator('[data-pull-warning="local"]')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /^Pull/ }).first().click();
  const local = page.locator('[data-pull-check="local"]');
  await expect(local.getByText('Your changes are in the way')).toBeVisible();
  await local.getByRole('button', { name: 'Stash 2 files…' }).click();
  await expect(page.getByText('Only these 2 files are stashed', { exact: false })).toBeVisible();

  await page.evaluate(() => localStorage.setItem('angkorgit-demo-pull-preview', 'off'));
  await page.reload();
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-pull-warning]')).toHaveCount(0);
});

test('graph nodes whose lanes leave the column pin to its edges while the lanes scroll under them', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('angkorgit-demo-busy-graph', '1'));
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-graph-scrollbar]')).toBeVisible();
  const placement = () =>
    page.evaluate(() => {
      const nodes = [...document.querySelectorAll<HTMLElement>('[role=table] [role=row] [data-graph-node]')];
      let outside = 0;
      let pinned = 0;
      for (const node of nodes) {
        const box = node.getBoundingClientRect();
        const gutter = node.parentElement!.getBoundingClientRect();
        if (box.left < gutter.left - 1 || box.right > gutter.right + 1) outside++;
        if (node.style.transform) pinned++;
      }
      return { nodes: nodes.length, outside, pinned };
    });
  const rest = await placement();
  expect(rest.nodes).toBeGreaterThan(10);
  expect(rest.outside).toBe(0);
  expect(rest.pinned).toBeGreaterThan(0);
  const list = page.getByRole('table', { name: 'Commits' });
  const box = (await list.boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + 200);
  for (let i = 0; i < 30; i++) await page.mouse.wheel(20, 0);
  await expect.poll(() => list.evaluate((el) => Number(el.getAttribute('data-graph-scroll-x')))).toBeGreaterThan(100);
  const scrolled = await placement();
  expect(scrolled.outside).toBe(0);
  expect(scrolled.pinned).toBeGreaterThan(0);
});

test('a squeezed same-name tab hint keeps a few letters instead of one', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    const names = ['tycho', 'kirby', 'picasso', 'core.api', 'coloris', 'monika', 'crosspromotionmodule', 'promodia', 'schedudia', 'eyebreak', 'angkorgit'];
    const paths = [...names.map((name) => `/Users/demo/projects/${name}`), '/Users/demo/forks/angkorgit'];
    localStorage.setItem('angkorgit-ui', JSON.stringify({ state: { repoTabs: paths, worktreeTabs: [] }, version: 0 }));
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const hint = page.locator('[data-tab-path="/Users/demo/forks/angkorgit"] [data-tab-hint]');
  await expect(hint).toHaveText('forks');
  await page.setViewportSize({ width: 480, height: 900 });
  await expect(page.locator('[data-tab-overflow]')).toBeVisible();
  expect((await hint.boundingBox())!.width).toBeGreaterThanOrEqual(18);
});

test('a long same-name tab keeps its folder hint inside the tab', async ({ page }) => {
  const name = 'feature-with-a-long-branch-name-for-testing';
  const twins = [`/Users/demo/work/frontend/${name}`, `/Users/demo/work/backend/${name}`];
  await page.addInitScript((twins) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem(
      'angkorgit-ui',
      JSON.stringify({ state: { repoTabs: [...twins, '/Users/demo/projects/angkorgit'], worktreeTabs: [] }, version: 0 }),
    );
  }, twins);
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  await page.locator(`[data-tab-path="${twins[1]}"]`).click();
  for (const [path, folder] of [
    [twins[0], 'frontend'],
    [twins[1], 'backend'],
  ]) {
    const tab = page.locator(`[data-tab-path="${path}"]`);
    const hint = tab.locator('[data-tab-hint]');
    await expect(hint).toHaveText(folder);
    const tabBox = (await tab.boundingBox())!;
    const hintBox = (await hint.boundingBox())!;
    expect(hintBox.x).toBeGreaterThanOrEqual(tabBox.x);
    expect(hintBox.x + hintBox.width).toBeLessThanOrEqual(tabBox.x + tabBox.width);
    expect(hintBox.width).toBeGreaterThanOrEqual(18);
  }
});

test('switching between dark and light recolours every control in the same frame', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  for (const theme of ['light', 'angkor-dusk']) {
    const lagging = await page.evaluate(async (theme) => {
      const { useSettings } = await import('/src/features/settings/store.ts');
      const elements = [...document.querySelectorAll<HTMLElement | SVGElement>('body *')];
      const snap = () =>
        elements.map((el) => {
          const style = getComputedStyle(el);
          return `${style.backgroundColor}|${style.borderTopColor}|${style.color}|${style.fill}`;
        });
      useSettings.getState().setTheme(theme as 'light');
      const frames: string[][] = [];
      const start = performance.now();
      await new Promise<void>((resolve) => {
        const tick = () => {
          frames.push(snap());
          if (performance.now() - start < 300) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
      const final = frames[frames.length - 1];
      return elements
        .filter((el, i) => el.isConnected && frames.some((frame) => frame[i] !== final[i]))
        .map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute('class')?.slice(0, 60) ?? ''}`);
    }, theme);
    expect(lagging).toEqual([]);
  }
  await expect(page.locator('html')).not.toHaveClass(/no-transitions/);
  expect(await page.getByPlaceholder('Search commits…').evaluate((el) => getComputedStyle(el).transitionDuration)).not.toBe('0s');
});

test('a diff line menu copies the file location with the clicked column', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void ((window as unknown as { __copied: string }).__copied = text) },
    });
  });
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await page.getByText('palette-seed.sql').first().click();
  await page.waitForSelector('[data-diff-layer] [data-diff-row]', { timeout: 10_000 });
  await page.waitForTimeout(500);

  const target = await page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-diff-pane="new"] [data-diff-layer] > [data-diff-row]')];
    const row = rows.find((r) => {
      const box = r.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + 30, box.top + box.height / 2);
      const end = document.elementFromPoint(box.left + 600, box.top + box.height / 2);
      return (r.textContent ?? '').length > 12 && (r.textContent ?? '').length < 60 && !!hit && r.contains(hit) && !!end && r.contains(end) && box.top > 120;
    })!;
    const gutter = [...document.querySelectorAll<HTMLElement>('div.absolute.left-0.flex.w-full')].find(
      (g) => g.style.transform === row.style.transform && g.children.length >= 3,
    )!;
    const lineNo = gutter.children[1].textContent || gutter.children[0].textContent;
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let remaining = 6;
    let rect: DOMRect | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0;
      if (remaining < length) {
        const range = document.createRange();
        range.setStart(node, remaining);
        range.setEnd(node, remaining + 1);
        rect = range.getBoundingClientRect();
        break;
      }
      remaining -= length;
    }
    const box = row.getBoundingClientRect();
    return {
      lineNo,
      charX: rect!.left + rect!.width * 0.75,
      y: box.top + box.height / 2,
      endX: box.left + 600,
    };
  });

  await page.mouse.click(target.charX, target.y, { button: 'right' });
  const item = page.getByRole('menuitem', { name: /Copy path and line/ });
  await expect(item).toHaveAttribute('data-copy-location', `src/data/palette-seed.sql:${target.lineNo}:7`);
  await expect(item).toContainText(`palette-seed.sql:${target.lineNo}:7`);
  await item.click();
  await expect(page.getByText('Path and line copied')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __copied: string }).__copied)).toBe(
    `src/data/palette-seed.sql:${target.lineNo}:7`,
  );

  await page.mouse.click(target.endX, target.y, { button: 'right' });
  await expect(item).toHaveAttribute('data-copy-location', `src/data/palette-seed.sql:${target.lineNo}`);
  await page.keyboard.press('Escape');
});

test('two selected commits can be compared with the same file list and diff panel', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.getByPlaceholder('Search commits…')).toBeVisible({ timeout: 10_000 });
  const rows = page.getByRole('row');
  const hashOf = async (n: number) => (await rows.nth(n).getByTitle('Copy full hash').textContent())!.trim();
  const newer = await hashOf(1);
  const older = await hashOf(3);

  await rows.nth(1).click();
  await rows.nth(3).click({ modifiers: ['ControlOrMeta'] });
  await rows.nth(3).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Compare these commits' }).click();

  const inspector = page.locator('aside[aria-label="Inspector"]');
  const header = inspector.locator('[data-compare-header]');
  await expect(inspector.getByText('Compare', { exact: true })).toBeVisible();
  await expect(header.locator('[data-compare-row="from"]')).toContainText(older);
  await expect(header.locator('[data-compare-row="to"]')).toContainText(newer);
  await expect(inspector.getByRole('button', { name: 'Edit commit message' })).toHaveCount(0);
  await expect(inspector.getByRole('button', { name: /Explain with AI/ })).toHaveCount(0);

  await inspector.getByText('GraphRow.tsx').first().click();
  await expect(page.locator('[data-diff-range]')).toHaveText(`${older}..${newer}`);
  await page.getByRole('button', { name: 'Show all files' }).click();
  await expect(page.locator('[data-all-changes]')).toContainText(`${older}..${newer}`);
  await page.getByRole('button', { name: 'Show one file' }).click();
  await expect(page.locator('[data-diff-range]')).toHaveText(`${older}..${newer}`);

  await header.getByRole('button', { name: 'Swap the compared commits' }).click();
  await expect(header.locator('[data-compare-row="from"]')).toContainText(newer);
  await expect(header.locator('[data-compare-row="to"]')).toContainText(older);
  await expect(page.locator('[data-diff-range]')).toHaveCount(0);

  await rows.nth(2).click();
  await expect(inspector.locator('[data-compare-header]')).toHaveCount(0);
  await expect(inspector.getByText('Commit', { exact: true })).toBeVisible();

  await rows.nth(1).click();
  await rows.nth(2).click({ modifiers: ['ControlOrMeta'] });
  await rows.nth(3).click({ modifiers: ['ControlOrMeta'] });
  await rows.nth(3).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /Cherry-pick 3 commits/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Compare these commits' })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

const editDemoFile = async (page: Page, name: string) => {
  await page.getByText(name).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit file' }).click();
  await expect(page.getByLabel(/^Contents of /)).toBeVisible();
};

test('the editor asks before overwriting a file that changed on disk', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await editDemoFile(page, 'palette-seed.sql');
  const editor = page.getByLabel(/^Contents of /);
  const save = page.getByRole('button', { name: 'Save', exact: true });

  await editor.fill('mine\n');
  await page.evaluate(() => localStorage.setItem('angkorgit-demo-file-changed', '1'));
  await save.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('File changed on disk')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveValue('mine\n');
  await expect(page.getByText('unsaved', { exact: true })).toBeVisible();

  await save.click();
  await dialog.getByRole('button', { name: 'Overwrite' }).click();
  await expect(page.getByText('unsaved', { exact: true })).not.toBeVisible();
  await page.getByRole('button', { name: 'Close editor' }).click();
  await editDemoFile(page, 'palette-seed.sql');
  await expect(editor).toHaveValue('mine\n');
});

test('unsaved editor text survives opening a diff and switching repositories', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await editDemoFile(page, 'palette-seed.sql');
  const editor = page.getByLabel(/^Contents of /);
  await editor.fill('half finished');

  await page.getByText('Architecture.md').first().click();
  await expect(page.getByRole('button', { name: 'Close diff' })).toBeVisible();
  await expect(page.getByText('Unsaved edits to palette-seed.sql are kept')).toBeVisible();
  await page.keyboard.press('Escape');
  await editDemoFile(page, 'palette-seed.sql');
  await expect(editor).toHaveValue('half finished');

  await page.keyboard.press('ControlOrMeta+p');
  await page.getByPlaceholder(/^Search recent repositories/).fill('temple-ui');
  await page.keyboard.press('Enter');
  await expect(page.locator('[role=tab][aria-selected=true]')).toContainText('temple-ui');
  await expect(editor).not.toBeVisible();
  await page.keyboard.press('ControlOrMeta+1');
  await expect(editor).toHaveValue('half finished');

  await page.getByRole('button', { name: 'Close editor' }).click();
  await page.getByRole('button', { name: 'Close without saving' }).click();
  await expect(editor).not.toBeVisible();
  await editDemoFile(page, 'palette-seed.sql');
  await expect(editor).not.toHaveValue('half finished');
});

test('the commit panel joins lines that were wrapped for the terminal', async ({ page }) => {
  await page.goto('/');
  await page.getByText('angkorgit', { exact: true }).first().click();
  await expect(page.locator('[data-commit-count]')).toHaveText('400 commits');
  await page.getByText('feat(graph): virtualize commit rows').first().click();
  const body = page.locator('pre', { hasText: 'dropped frames' });
  await expect(body).toHaveText(
    /on every scroll, so a long history dropped frames\.\n\n- keep the measured .* instead of asking the browser again\n- skip rows that never mounted$/,
  );
});
