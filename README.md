# Project Name and Description

WedPlan is a wedding planning platform backend for authentication, wedding service listings, booking requests, vendor subscriptions, and admin management.

## Important Features

- Better Auth sessions and JWT verification with server-side role and ownership checks.
- MongoDB-backed users, services, bookings, and transactions.
- ImgBB image uploads and Stripe Checkout with subscription activation after verified webhooks.
- Premium costs 9.99 USD per month in Stripe test mode.

## Technology Stack

Express.js, TypeScript, MongoDB, Better Auth, JWT, Stripe Checkout, and ImgBB.

## Installation Instructions

1. Install Node.js and npm.
2. Run `npm install` in this repository.
3. Copy `.env.example` to `.env`.
4. Replace every placeholder with the appropriate database, Better Auth, Google OAuth, ImgBB, Stripe, client URL, and admin seed values.

## How to Run the Project Locally

1. Start MongoDB and configure `MONGODB_URI` and `MONGODB_DB_NAME`.
2. Set `BETTER_AUTH_URL` to `http://127.0.0.1:5000` and `CLIENT_URL` to `http://127.0.0.1:3000`.
3. Run `npm run seed:admin` to create the configured admin account.
4. Run `npm run dev`; check `http://127.0.0.1:5000/api/health`.
5. Run `npm run build` and `npm start` for a production build.

## Live Website Link

`https://REPLACE_WITH_LIVE_SITE_URL`

## Client and Server Repository Links

- Client: `https://github.com/REPLACE_WITH_USERNAME/wedplan-client`
- Server: `https://github.com/REPLACE_WITH_USERNAME/wedplan-server`
