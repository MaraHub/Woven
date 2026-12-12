# Dwro

A minimalist, editorial-style gifting and shared-aspiration platform. The original paper, forest, serif, and landscape direction remains the visual foundation.

## Project structure

```text
assets/                     Wordmark and landscape photography
css/tokens.css              Brand and semantic design tokens
css/base.css                Reset, typography, accessibility, page primitives
css/components.css          Header, buttons, forms, cards, and responsive components
css/pages.css               Reusable marketing, account, dashboard, and journey layouts
js/main.js                  Page entry point and page-specific lazy loading
js/site.js                  Shared shell, navigation, auth state, and create-journey flow
js/auth.js                  Azure Static Web Apps identity and safe return paths
js/api.js                   Same-origin JSON API client
js/dashboard.js             User dashboard and journey sharing controls
js/journey.js               Shared journey detail and pledge interaction
api/src/index.js             Azure Functions API
staticwebapp.config.json    Azure routes, Google auth, and API runtime
scripts/                    Azure provisioning and deployment commands
```

Each HTML file is an independent page. The shared header/footer are mounted into page placeholders by `site.js`. CSS loads in token → base → component → page order. `main.js` initializes the shell, then imports dashboard or journey code only on pages that need it.

## Authentication and data

Authentication uses Google through Azure Static Web Apps. A first successful sign-in creates a Dwro profile on the first API request. Dwro stores a provider-scoped user ID and the provider’s display name and email when available; Google keeps the password.

The Azure Functions API uses Azure Table Storage in one standard storage account. It creates three tables on first use:

| Table | Partition key | Row key | Stored records |
| --- | --- | --- | --- |
| `WovenUsers` | Provider | User ID hash | Dwro profile, display name, email, creation time |
| `WovenJourneys` | Owner ID | Journey ID | Aspiration, description, target, private/unlisted visibility, owner |
| `WovenContributions` | Contributor ID | Contribution ID | Pledge amount, optional message, journey reference, simulated status |

Journeys are private by default. Owners can explicitly enable an unlisted link or turn link sharing off. A signed-in person with an active link can view a shared journey and leave a pledge. Pledges are database records only; Dwro does not collect or transfer money. Journey pages show aggregate pledge progress, not other contributors’ names or messages.

## Run locally

Install Node.js 22+, Azure Functions Core Tools v4, and the Azure Static Web Apps CLI. The SWA CLI supplies a local mock sign-in page for the Google route.

```bash
npm --prefix api install
cp api/local.settings.example.json api/local.settings.json
```

In one terminal, start Azurite for the Functions host:

```bash
npx --yes azurite --silent --location .azurite --debug .azurite/debug.log
```

The example local settings already use Azurite's local Tables endpoint. Keep `api/local.settings.json` local; it is ignored by Git. In another terminal, start the frontend, API, and local auth emulator:

```bash
npx @azure/static-web-apps-cli@latest start ./ --api-location ./api --api-language node --api-version 22
```

Open the localhost URL printed by the CLI. The local auth UI creates a mock identity; it does not test the live Google OAuth registration.

## Publish to the Azure account

These commands provision one Azure Storage account for Tables and an Azure Static Web App on the Standard tier. Standard is required for the Google provider registration used here. By default the script creates a new resource group; setting `WOVEN_RESOURCE_GROUP` reuses that group and derives the same WOVEN names from it. Provisioning creates billable Azure resources.

First sign in and choose the subscription that should own the new resources:

```bash
az login
az account list --output table
az account set --subscription "<YOUR_SUBSCRIPTION_ID>"
```

Provision the resources (default region: West Europe; change with `AZURE_REGION` if needed):

```bash
bash scripts/provision-azure.sh
```

The script prints the resource names, site URL, and Google OAuth callback URL. In Google Cloud Console, create a Web OAuth client and add the printed callback URL as an authorized redirect URI: `https://<site>/.auth/login/google/callback`.

The provision script stores the Storage Tables connection string in the Static Web App’s server-side application settings. On a new deployment, save Google OAuth credentials once with `scripts/configure-google-auth.sh`. Azure keeps them in server-side settings, so later publishes do not ask for them again. For the existing Dwro site, Google sign-in is already working, so those credentials are saved; skip configuration and just deploy:

```bash
export WOVEN_RESOURCE_GROUP="rg-woven-1796766965-23849"
bash scripts/publish-azure.sh
```

The publish script stages the static site into `.swa-deploy/site/`, installs the API dependencies, and deploys the site together with `api/`. Azure returns the site’s `*.azurestaticapps.net` hostname.

### Automatic deployment from GitHub

The workflow at `.github/workflows/deploy-azure.yml` deploys the site and API whenever a commit reaches `main`, and supports manual runs from the GitHub Actions tab.

Create an **empty** GitHub repository (do not initialize it with a README or other files). Before the first push, add the repository Actions secret `AZURE_STATIC_WEB_APPS_API_TOKEN`. You can do this in GitHub under **Settings → Secrets and variables → Actions → New repository secret**. Retrieve the Azure deployment token by running:

```bash
az staticwebapp secrets list --name woven179676696523849 --resource-group rg-woven-1796766965-23849 --query properties.apiKey --output tsv
```

Copy the output into the secret’s value field; do not share it in chat or commit it to the repository. Then, from the project folder, connect and push the repository:

```bash
git add .
git commit -m "Initial Dwro app"
git remote add origin https://github.com/<OWNER>/<REPOSITORY>.git
git push -u origin main
```

Replace `<OWNER>/<REPOSITORY>` with the repository you created. Each later push to `main` deploys the site and API automatically.

## Important scope

- A Google OAuth app registration must be created before live sign-in works. Add the exact Azure callback URL shown by the provisioning script.
- The Storage Tables connection string is stored as a server-side Azure application setting. It is not sent to the browser or checked into the project. Azure Tables is a simple key-value store suited to this prototype; queries that aggregate a journey's pledges scan matching table rows, so move to a relational database or a partition-aware design if reporting or traffic grows substantially. For managed identity, move the API to a linked Azure Functions app and grant it the `Storage Table Data Contributor` role.
- Account linking, passwordless email, invitation delivery, payment processing, refunds, moderation, data export/deletion workflows, and production abuse controls are not implemented. Pledge amounts are not payments.
- Do not put sensitive personal or child information in journey descriptions. Private journeys are owner-only; unlisted journeys can be read by anyone who has the link and signs in.
