import { expect, test } from '@playwright/test';

const book = { id: 8, title: 'Северный ветер', author: 'Анна Волкова', condition: 'Отличное',
  publisher: 'Эксмо', year: 2005, price: 250, stock: 0, image_url: null, status: 'APPROVED' };

for (const width of [360, 1280]) {
  test('catalog filters, pagination, and direct link at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/auth/refresh', (route) => route.fulfill({ status: 401 }));
    await page.route('**/catalog/categories', (route) => route.fulfill({ json: [] }));
    await page.route('**/catalog/items?*', (route) => {
      const current = Number(new URL(route.request().url()).searchParams.get('page'));
      return route.fulfill({ json: { items: [book], total: 14, page: current, pages: 2, size: 12 } });
    });
    await page.route('**/catalog/items/8', (route) => route.fulfill({ json: {
      ...book, description: 'Описание книги', category: null,
      characteristics: [{ name: 'condition', value: 'Старое значение' }, { name: 'ISBN', value: '123' }],
    } }));
    await page.goto('/?page=2');
    if (width === 360) await page.getByRole('button', { name: 'Фильтры' }).click();
    await page.getByLabel('Состояние').selectOption('Б/у');
    await page.getByLabel('Издательство').fill('Эксмо');
    await page.getByLabel('Год от').selectOption('2000');
    await page.getByLabel('Сортировка').selectOption('price_asc');
    const filtered = page.waitForRequest((request) => {
      const params = new URL(request.url()).searchParams;
      return params.get('condition') === 'Б/у' && params.get('publisher') === 'Эксмо'
        && params.get('year_from') === '2000' && params.get('page') === '1'
        && params.get('sort') === 'price_asc';
    });
    await page.getByRole('button', { name: 'Применить' }).click();
    await filtered;
    await expect(page.getByText('Страница 1 из 2')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Нет в наличии' })).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    const title = page.getByRole('button', { name: book.title });
    await title.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(book.publisher)).toBeVisible();
    await expect(dialog.getByText('ISBN')).toBeVisible();
    await expect(dialog.getByText('Старое значение')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Закрыть' })).toBeFocused();
    expect(new URL(page.url()).searchParams.get('book')).toBe('8');
    await page.keyboard.press('Escape');
    await expect(title).toBeFocused();
    await title.click();
    await page.reload();
    await expect(dialog.getByText('Описание книги')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.goBack();
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toBeHidden();
  });
}

test('retries a failed catalog request and hides unpublished details', async ({ page }) => {
  let available = false;
  await page.route('**/auth/refresh', (route) => route.fulfill({ status: 401 }));
  await page.route('**/catalog/categories', (route) => route.fulfill({ json: [] }));
  await page.route('**/catalog/items?*', (route) => {
    if (!available) {
      return route.fulfill({ status: 503 });
    }
    return route.fulfill({ json: { items: [], total: 0, page: 1, pages: 1, size: 12 } });
  });
  await page.route('**/catalog/items/99', (route) => route.fulfill({ json: { ...book, status: 'PENDING' } }));
  await page.goto('/');
  const retry = page.getByRole('button', { name: 'Повторить' });
  await expect(retry).toBeVisible();
  available = true;
  await retry.click();
  await expect(page.getByText('Книг по заданным фильтрам пока нет.')).toBeVisible();
  await page.goto('/?book=99');
  await expect(page.getByText('Объявление недоступно')).toBeVisible();
  await expect(page.getByText(book.title)).toHaveCount(0);
});

test('public catalog through the running Gateway', async ({ page }) => {
  test.skip(!process.env.STOREFRONT_URL, 'Set STOREFRONT_URL to the running Compose storefront');
  const catalog = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/catalog/items' && response.status() === 200,
  );
  await page.goto('/');
  const response = await catalog;
  expect(response.headers()['content-type']).toContain('application/json');
  await expect(page.getByText(/Найдено:/)).toBeVisible();
});

test('seller writes edition fields and preserves duplicate ordering on an unrelated edit', async ({ page }) => {
  const token = 'header.' + Buffer.from(JSON.stringify({ sub: 'seller', role: 'SELLER' })).toString('base64url') + '.signature';
  const sellerBook = {
    ...book, seller_id: 'seller', category_id: 1, description: 'Описание книги', year: null,
    characteristics: [
      { id: 8, name: 'condition', value: 'Отличное' },
      { id: 9, name: '\tyear\r', value: 'старый' },
      { id: 3, name: 'Состояние', value: 'Хорошее' },
      { id: 4, name: 'ISBN', value: '123' },
    ],
  };
  await page.route('**/auth/refresh', (route) => route.fulfill({ json: { accessToken: token } }));
  await page.route('**/catalog/recommendations', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/cart', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/catalog/categories', (route) => route.fulfill({ json: [{ id: 1, name: 'Книги' }] }));
  await page.route('**/catalog/items?*', (route) => route.fulfill({
    json: { items: [sellerBook], total: 1, page: 1, pages: 1 },
  }));
  await page.route('**/catalog/items/8', (route) => route.fulfill({ json: sellerBook }));
  await page.route('**/catalog/items', (route) => route.fulfill({ json: { ...sellerBook, id: 9, status: 'PENDING' } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Мои товары' }).click();
  await page.getByRole('button', { name: 'Править', exact: true }).click();
  const condition = page.getByRole('textbox', { name: 'Состояние', exact: true });
  await expect(condition).toHaveValue('Отличное');
  const year = page.getByRole('textbox', { name: 'Год издания', exact: true });
  await expect(year).toHaveValue('старый');
  await page.getByLabel('Цена (₽)').fill('300');
  const update = page.waitForRequest((request) => request.method() === 'PUT');
  await page.getByRole('button', { name: 'Сохранить изменения' }).click();
  expect((await update).postDataJSON().characteristics).toEqual([
    { name: 'ISBN', value: '123' },
    { name: 'Состояние', value: 'Хорошее' },
    { name: 'condition', value: 'Отличное' },
    { name: '\tyear\r', value: 'старый' },
  ]);
  await page.getByRole('button', { name: 'Править', exact: true }).click();
  await expect(condition).toHaveValue('Отличное');
  await condition.clear();
  await year.clear();
  const cleared = page.waitForRequest((request) => request.method() === 'PUT');
  await page.getByRole('button', { name: 'Сохранить изменения' }).click();
  expect((await cleared).postDataJSON().characteristics).toEqual([{ name: 'ISBN', value: '123' }]);

  await expect(page.getByRole('heading', { name: 'Добавить новую книгу' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Название', exact: true }).fill('Книга');
  await page.getByRole('textbox', { name: 'Автор', exact: true }).fill('Автор');
  await page.getByLabel('Описание').fill('Описание');
  await page.getByLabel('Цена (₽)').fill('200');
  await condition.fill('Хорошее');
  await page.getByLabel('Издательство').fill('Эксмо');
  await year.fill('190x');
  await page.getByRole('button', { name: 'Отправить на модерацию' }).click();
  await expect(page.getByText('Укажите год от 1 до 9999 без ведущих нулей.')).toBeVisible();
  await year.fill('1901');
  const created = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/catalog/items'));
  await page.getByRole('button', { name: 'Отправить на модерацию' }).click();
  expect((await created).postDataJSON().characteristics).toEqual(expect.arrayContaining([
    { name: 'Состояние', value: 'Хорошее' },
    { name: 'Издательство', value: 'Эксмо' },
    { name: 'Год издания', value: '1901' },
  ]));
  await expect(page.getByText(/создана и отправлена на модерацию/)).toBeVisible();
});

test('seller scans a photo and chooses a category from the full list', async ({ page }) => {
  const token = 'header.' + Buffer.from(JSON.stringify({ sub: 'seller', role: 'SELLER' })).toString('base64url') + '.signature';
  await page.route('**/auth/refresh', (route) => route.fulfill({ json: { accessToken: token } }));
  await page.route('**/catalog/recommendations', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/cart', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/catalog/categories', (route) => route.fulfill({
    json: [{ id: 2, name: 'Фантастика' }, { id: 1, name: 'Детективы' }, { id: 3, name: 'Поэзия' }],
  }));
  await page.route('**/catalog/items?*', (route) => route.fulfill({
    json: { items: [], total: 0, page: 1, pages: 1 },
  }));
  await page.route('**/catalog/book-descriptions/suggest', (route) => {
    expect(route.request().headers()['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(route.request().headers()['idempotency-key']).toBeTruthy();
    return route.fulfill({
      json: {
        status: 'library',
        result: { book: { title: 'Книга с фото', author: 'Автор книги' }, description: 'Аннотация', description_id: 7 },
      },
    });
  });
  await page.route('**/catalog/items', (route) => route.fulfill({
    json: { ...book, id: 9, status: 'PENDING' },
  }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Мои товары' }).click();
  await expect(page.getByLabel('Категория', { exact: true }).locator('option')).toHaveCount(4);
  await page.getByLabel('Поиск категории').fill('поэз');
  await expect(page.getByRole('option', { name: 'Детективы' })).toHaveCount(0);
  await page.getByLabel('Категория', { exact: true }).selectOption('3');
  await page.getByLabel('Фото книги').setInputFiles({
    name: 'cover.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('mock photo'),
  });
  await page.getByRole('button', { name: 'Распознать по фото' }).click();
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue('Книга с фото');
  await expect(page.getByRole('textbox', { name: 'Автор', exact: true })).toHaveValue('Автор книги');
  await expect(page.getByLabel('Описание')).toHaveValue('Аннотация');
  await page.getByLabel('Цена (₽)').fill('200');
  const created = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/catalog/items'));
  await page.getByRole('button', { name: 'Отправить на модерацию' }).click();
  expect((await created).postDataJSON()).toMatchObject({ category_id: 3, description_source_id: 7 });
});

test('late catalog responses leave the latest search visible', async ({ page }) => {
  let release = () => {};
  const wait = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/auth/refresh', (route) => route.fulfill({ status: 401 }));
  await page.route('**/catalog/categories', (route) => route.fulfill({ json: [] }));
  await page.route('**/catalog/items?*', async (route) => {
    const search = new URL(route.request().url()).searchParams.get('search');
    if (search === 'Старый запрос') await wait;
    return route.fulfill({ json: { items: search ? [{ ...book, title: search }] : [], total: 1, page: 1, pages: 1 } });
  });
  await page.goto('/');
  const search = page.getByLabel('Название или автор');
  await search.fill('Старый запрос');
  const first = page.waitForRequest((request) => new URL(request.url()).searchParams.get('search') === 'Старый запрос');
  await page.getByRole('button', { name: 'Применить' }).click();
  await first;
  await search.fill('Последний запрос');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page.getByRole('heading', { name: 'Последний запрос' })).toBeVisible();
  const response = page.waitForResponse((response) => new URL(response.url()).searchParams.get('search') === 'Старый запрос');
  release();
  await response;
  await expect(page.getByRole('heading', { name: 'Последний запрос' })).toBeVisible();
});
