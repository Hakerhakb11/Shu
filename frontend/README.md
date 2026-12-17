# Shu bookstore

Browse and filter used-book listings, inspect editions and add available copies to the cart. Sellers can record copy condition, publisher and year.

## Install

Use Node.js 22 and npm for local development. Run the existing Auth, Catalog, Cart and API Gateway services, with PostgreSQL, Redis and matching RSA keys for Auth and Gateway. See the [repository instructions](../README.md). [Русская версия](README_RUS.md).

From this directory:

```powershell
npm ci
npm run dev
```

Open [the development storefront](http://localhost:5173). By default Vite proxies requests to Gateway on port 8080. Set `VITE_GATEWAY_URL` before starting Vite to use a different address.

For Compose, set `AUTH_JWT_PRIVATE_KEY_PEM` to the PKCS#8 private key and `AUTH_JWT_PUBLIC_KEY_PEM` to its SPKI public key. Set `JWT_PUBLIC_KEY_PATH` to the file containing the same public key for Gateway. The example uses local HTTP. For HTTPS, set `AUTH_COOKIE_SECURE=true` and configure the storefront proxy to validate `Origin` against the public HTTPS address. Run from the repository root:

```powershell
docker compose up --build frontend
```

Compose serves the storefront through Nginx on port 3000 by default. Change it with `FRONTEND_PORT` when needed. For a populated catalog, create a category and listing, then approve the listing with a moderator account.

## Usage

Search by title or author and refine the results by category, price, condition, publisher or year. The catalog URL records the applied filters, current page and open listing.

Build and run browser checks from this directory:

```powershell
npm run build
npx playwright install chromium
npm run test:browser
```

Set `BROWSER_PATH` to an installed Chromium executable to use it for the tests. To test the live Compose storefront, set `STOREFRONT_URL` to its address and run:

```powershell
npm run test:browser -- -g 'through the running Gateway'
```
