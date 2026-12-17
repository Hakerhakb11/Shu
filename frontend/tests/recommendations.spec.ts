import { expect, test, type Page } from '@playwright/test';

const item = {
  id: 8, title: 'Книга каталога', author: 'Анна Волкова', condition: 'Отличное',
  publisher: 'Эксмо', year: 2005, price: 250, stock: 1, image_url: null, status: 'APPROVED',
};
const suggestion = { ...item, title: 'Первая подборка' };
const token = (subject: string) => 'head.' + Buffer.from(JSON.stringify({ sub: subject, role: 'CLIENT' })).toString('base64url') + '.signature';

async function catalog(page: Page) {
  await page.route('**/catalog/categories', (route) => route.fulfill({ json: [] }));
  await page.route('**/catalog/items?*', (route) => route.fulfill({
    json: { items: [item], total: 1, page: 1, pages: 1 },
  }));
  await page.route('**/catalog/items/8', (route) => route.fulfill({
    json: { ...item, description: 'Публичная карточка', characteristics: [] },
  }));
  await page.route('**/cart', (route) => route.fulfill({ json: { items: [], total_price: 0 } }));
}

async function submitAuth(page: Page, mode: 'login' | 'register') {
  if (mode === 'register') await page.getByRole('button', { name: 'Регистрация' }).click();
  await page.getByLabel('Email').fill('reader@example.com');
  await page.getByLabel('Пароль').fill('password123');
  await page.locator('form').getByRole('button', { name: mode === 'login' ? 'Войти' : 'Создать аккаунт' }).click();
}

for (const width of [360, 1280]) {
  test('registration resets catalog and a displayed book records a view at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await catalog(page);
    let loggedIn = false;
    let views = 0;
    let recommendationCalls = 0;
    await page.route('**/auth/refresh', (route) => route.fulfill({ status: 401 }));
    await page.route('**/auth/register', (route) => route.fulfill({ status: 201, json: { id: 'alice' } }));
    await page.route('**/auth/login', (route) => {
      loggedIn = true;
      return route.fulfill({ json: { accessToken: token('alice') } });
    });
    await page.route('**/catalog/recommendations', (route) => {
      recommendationCalls++;
      expect(loggedIn).toBe(true);
      return route.fulfill({ json: { items: [{ ...suggestion, title: views ? 'После просмотра' : suggestion.title }] } });
    });
    await page.route('**/catalog/recommendations/views', (route) => {
      views++;
      expect(route.request().postDataJSON()).toEqual({ item_id: 8 });
      expect(route.request().headers().authorization).toBe('Bearer ' + token('alice'));
      return route.fulfill({ status: 204 });
    });
    await page.goto('/?search=Старый&page=2&book=8');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('Публичная карточка')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    expect(recommendationCalls).toBe(0);
    expect(views).toBe(0);
    await submitAuth(page, 'register');
    const recommendations = page.getByRole('region', { name: 'Рекомендуем' });
    await expect(recommendations.getByRole('button', { name: suggestion.title })).toBeVisible();
    expect(new URL(page.url()).search).toBe('');
    await recommendations.getByRole('button', { name: suggestion.title }).click();
    await expect(page.getByRole('dialog').getByText('Публичная карточка')).toBeVisible();
    await expect.poll(() => views).toBe(1);
    await page.keyboard.press('Escape');
    await expect(recommendations.getByText('После просмотра')).toBeVisible();
  });
}

test('expired cart session supports normal login to cart and registration to clean home', async ({ page }) => {
  await catalog(page);
  let expireCart = false;
  await page.route('**/auth/refresh', (route) => expireCart
    ? route.fulfill({ status: 401 })
    : route.fulfill({ json: { accessToken: token('alice') } }));
  await page.route('**/auth/register', (route) => route.fulfill({ status: 201, json: { id: 'bob' } }));
  await page.route('**/auth/login', (route) => {
    expireCart = false;
    return route.fulfill({ json: { accessToken: token('bob') } });
  });
  await page.route('**/cart', (route) => expireCart
    ? route.fulfill({ status: 401 })
    : route.fulfill({ json: { items: [], total_price: 0 } }));
  await page.route('**/catalog/recommendations', (route) => route.fulfill({ json: { items: [suggestion] } }));
  const initialCart = page.waitForResponse((response) => response.url().endsWith('/cart') && response.status() === 200);
  await page.goto('/?search=Старый');
  await initialCart;
  expireCart = true;
  await page.getByRole('button', { name: 'Корзина' }).click();
  await submitAuth(page, 'login');
  await expect(page.getByRole('heading', { name: 'Корзина' })).toBeVisible();
  await page.getByRole('button', { name: 'Каталог', exact: true }).click();
  expireCart = true;
  await page.getByRole('button', { name: 'Корзина' }).click();
  await submitAuth(page, 'register');
  await expect(page.getByRole('heading', { name: 'Рекомендуем' })).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
});

for (const status of [200, 503]) {
  test('catalog remains usable with recommendation status ' + status, async ({ page }) => {
    await catalog(page);
    await page.route('**/auth/refresh', (route) => route.fulfill({ json: { accessToken: token('alice') } }));
    await page.route('**/catalog/recommendations', (route) => route.fulfill({ status, json: { items: [] } }));
    const response = page.waitForResponse((candidate) => candidate.url().endsWith('/catalog/recommendations'));
    await page.goto('/');
    await response;
    await expect(page.getByRole('heading', { name: item.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Рекомендуем' })).toHaveCount(0);
  });
}

test('logout and account switch cancel an outstanding recommendation refresh', async ({ page }) => {
  await catalog(page);
  let refreshStarted = false;
  let hold = () => {};
  const wait = new Promise<void>((resolve) => { hold = resolve; });
  let firstRefresh = true;
  await page.route('**/auth/refresh', async (route) => {
    if (firstRefresh) {
      firstRefresh = false;
      await route.fulfill({ json: { accessToken: token('alice') } });
    } else {
      refreshStarted = true;
      await wait;
      await route.fulfill({ json: { accessToken: token('bob') } }).catch(() => undefined);
    }
  });
  await page.route('**/auth/logout', (route) => route.fulfill({ status: 204 }));
  await page.route('**/auth/login', (route) => route.fulfill({ json: { accessToken: token('bob') } }));
  await page.route('**/catalog/recommendations', (route) => route.fulfill({
    json: { items: [{ ...suggestion, title: route.request().headers().authorization === 'Bearer ' + token('bob') ? 'Подборка Bob' : 'Подборка Alice' }] },
  }));
  const postedAs: string[] = [];
  await page.route('**/catalog/recommendations/views', (route) => {
    postedAs.push(route.request().headers().authorization);
    return route.fulfill({ status: 401 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Подборка Alice' }).click();
  await expect.poll(() => refreshStarted).toBe(true);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByText('Подборка Alice')).toHaveCount(0);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await submitAuth(page, 'login');
  await expect(page.getByText('Подборка Bob')).toBeVisible();
  hold();
  await expect(page.getByText('Подборка Alice')).toHaveCount(0);
  expect(postedAs).toEqual(['Bearer ' + token('alice')]);
});

test('late recommendations from the previous account never replace the active selection', async ({ page }) => {
  await catalog(page);
  await page.route('**/auth/refresh', (route) => route.fulfill({ json: { accessToken: token('alice') } }));
  await page.route('**/auth/logout', (route) => route.fulfill({ status: 204 }));
  await page.route('**/auth/login', (route) => route.fulfill({ json: { accessToken: token('bob') } }));
  let release = () => {};
  const wait = new Promise<void>((resolve) => { release = resolve; });
  let aliceStarted = false;
  await page.route('**/catalog/recommendations', async (route) => {
    const isAlice = route.request().headers().authorization === 'Bearer ' + token('alice');
    if (isAlice) {
      aliceStarted = true;
      await wait;
    }
    await route.fulfill({ json: { items: [{ ...suggestion, title: isAlice ? 'Выбор Alice' : 'Выбор Bob' }] } }).catch(() => undefined);
  });
  await page.goto('/');
  await expect.poll(() => aliceStarted).toBe(true);
  await page.getByRole('button', { name: 'Выйти' }).click();
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await submitAuth(page, 'login');
  await expect(page.getByText('Выбор Bob')).toBeVisible();
  release();
  await expect(page.getByText('Выбор Alice')).toHaveCount(0);
});

test('registration failure keeps the auth screen and catalog URL', async ({ page }) => {
  await catalog(page);
  await page.route('**/auth/refresh', (route) => route.fulfill({ status: 401 }));
  await page.route('**/auth/register', (route) => route.fulfill({ status: 409, json: { message: 'Адрес занят' } }));
  await page.goto('/?search=Старый&page=2');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await submitAuth(page, 'register');
  await expect(page.getByText('Адрес занят')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Создать аккаунт' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('page')).toBe('2');
});

test('new login waits for logout completion and survives reload', async ({ page }) => {
  await catalog(page);
  let subject = 'alice';
  let release = () => {};
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const sequence: string[] = [];
  await page.route('**/auth/refresh', (route) => route.fulfill({ json: { accessToken: token(subject) } }));
  await page.route('**/catalog/recommendations', (route) => route.fulfill({ json: {
    items: [{ ...suggestion, title: route.request().headers().authorization === 'Bearer ' + token('bob') ? 'Выбор Bob' : 'Выбор Alice' }],
  } }));
  await page.route('**/auth/logout', async (route) => {
    sequence.push('logout started');
    await wait;
    subject = '';
    sequence.push('logout completed');
    await route.fulfill({ status: 204 });
  });
  await page.route('**/auth/login', async (route) => {
    sequence.push('login started');
    subject = 'bob';
    await route.fulfill({ json: { accessToken: token(subject) } });
  });

  await page.goto('/');
  await expect(page.getByText('Выбор Alice')).toBeVisible();
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByText('Выбор Alice')).toHaveCount(0);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await submitAuth(page, 'login');
  await expect(page.getByRole('button', { name: 'Подождите...' })).toBeVisible();
  expect(sequence).toEqual(['logout started']);
  release();
  await expect(page.getByText('Выбор Bob')).toBeVisible();
  expect(sequence).toEqual(['logout started', 'logout completed', 'login started']);
  await page.reload();
  await expect(page.getByText('Выбор Bob')).toBeVisible();
});
