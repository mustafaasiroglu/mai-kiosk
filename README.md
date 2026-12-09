# MAI Kiosk

A browser-based event kiosk with four experiences: themed portraits, snack
packaging design, Time Travel radio-story videos, and Lezzet 2.0 portraits with
a chocolate robot. Choose Dark Kiosk, Copilot Chat.
**Demo Mode** uses saved examples without credentials, camera access, or model
calls. In **Live mode** user photos are processed by Microsoft MAI models.

## Run

Start the local server with Python 3.10+:

```powershell
python local_server.py --port 8000
```

- [Classic kiosk](https://mustafaasiroglu.github.io/mai-kiosk/)
- [Copilot Chat](https://mustafaasiroglu.github.io/mai-kiosk/copilot/?ui=chat)

For GitHub Pages, publish the branch and repository root that contain
`index.html`. Use HTTPS or localhost for Live mode and camera access.

## Yıldız Arena

Three competitive mini games with a leaderboard per game, mascot and name entry,
and three-layer name moderation. Specs and progress notes are in `docs/arena/`
(Turkish); the client/server contract is `arena/API.md`.

- Games: **Lezzet Kesici** (60 s slicing), **Gofret Kulesi** (stacking until a miss) and **Yıldız Koşusu** (3-lane runner). Each game lives in `arena/games/<id>/`
  with its own unit tests and browser test; the lobby shows a live, silent preview of each game.

## Live setup

### 1. Microsoft Foundry

1. In Azure Portal, [create a Microsoft Foundry resource](https://learn.microsoft.com/en-us/azure/ai-services/multi-service-resource)
   or reuse one. Choose a subscription, resource group, and region that supports
   the models you need. Open a Foundry project on that resource.
2. In [Microsoft Foundry](https://ai.azure.com/), go to **Build → Catalog → Model Catalog**.
   Select each model, choose **Deploy**, and copy its deployment name from **Build → Models → MAI-Image-2.7**.

   | Connections field | What to deploy on the same resource |
   |---|---|
   | **Image model deployment** | An [MAI model that supports image edits](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-mai-image), such as `MAI-Image-2.7` where available. |
   | **Text model deployment** | For Lab and Time Travel, a GPT chat deployment with image input and structured JSON output, such as `gpt-5.4-mini` where available. |

3. In Azure Portal, open the Foundry resource's **Keys and Endpoint** page.
   Copy a key into **Foundry API key**. For **Foundry endpoint**, use the
   resource URL `https://<resource-name>.services.ai.azure.com`, not a project
   or Playground URL. Time Travel also needs Speech access on this resource;
   choose a supported narrator under **Settings → Voice**.

### 2. Microsoft Web IQ (Time Travel only)

In Azure Portal, [create a **Microsoft Web IQ** resource](https://learn.microsoft.com/en-us/web-iq/get-started/deploy-azure-portal)
in a subscription. Open the [Web IQ Developer Portal](https://webiq.microsoft.ai/),
select **Get Started**, and link the same subscription and resource.
In [Profile Management](https://webiq.microsoft.ai/profiles), select that app
profile and create an API key. Paste the key, not the AppID or Foundry key, in
**WebIQ API key**.

### 3. Azure Blob Storage (optional QR sharing)

In Azure Portal, create or open a **Storage Account**. Under **Data storage →
Containers**, use a dedicated output container approved for [anonymous **Blob** reads](https://learn.microsoft.com/en-us/azure/storage/blobs/anonymous-read-access-configure).
Anyone with the unsigned QR link can view the file. If public reads are not
approved, leave direct Blob QR sharing off.

In the **same Storage Account**, open **Resource sharing (CORS) → Blob service**
and save this rule:

| Setting | Value |
|---|---|
| Allowed origins | `https://<YOURWEBSITE>` |
| Allowed methods | `PUT` |
| Allowed headers | `content-type,if-none-match,x-ms-blob-type,x-ms-blob-cache-control,x-ms-version` |
| Exposed headers | `x-ms-error-code` |
| Max age (seconds) | `300` |

Use your deployment's exact origin without a repository path or trailing
slash. Add `http://localhost:8000` separately if you upload directly from there.
If the browser's `OPTIONS` request returns 403, check that the rule is on the
Storage Account named in the SAS URL.

Open **Data storage → Containers → your container → … → Generate SAS**.
Under **Permissions**, select **Create only** (no Read, Write, List, or Delete).
Set **HTTPS only**, a start time that is already valid, and a short expiry.
Select **Generate SAS token and URL** and copy the full **Blob SAS URL** into
**Azure Blob container SAS URL**.
Generate it for the container, not a single blob or the whole account.

Photos and videos upload only when the visitor chooses to share. The QR never
contains the SAS. Use a lifecycle rule to limit retention. The local Python
`/s/` photo-sharing route is separate and does not run on GitHub Pages.

### 4. Launch the kiosk

Open **Settings → Connections**, enter the values above, and select
**Apply & Launch**. Enter the fixed PIN **2760**. The first Settings visit is
PIN-free; after launch, reopening Settings in that tab requires the PIN.
Leave the SAS blank to run without direct Blob QR sharing.

**Settings → General → Preferred Interface** switches interfaces without
losing the in-tab connection. Keys and SAS stay in that tab and are cleared
on reload. The PIN is not authentication. 

## Demo assets

The reference photo does not alter saved results. If an optional file is
missing, the kiosk uses its built-in demo. Only publish images you intend to
make available on the site.

## Checks

Run `npm test` with Node.js 22+ for the local unit checks. No Foundry or Azure
credentials are needed.
