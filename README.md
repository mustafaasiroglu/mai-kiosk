# MAI Kiosk

A browser-based Microsoft Foundry demo with four experiences: a themed portrait
studio, a snack design lab, a Time Travel radio story, and Lezzet 2.0, a photo
session with a chocolate robot. Use the classic kiosk or the Copilot Chat and
Cowork interfaces.

## Run

Start the local server with Python 3.10+:

```powershell
python local_server.py --port 8000
```

- [Classic kiosk](http://localhost:8000/)
- [Copilot Chat](http://localhost:8000/copilot/?ui=chat)
- [Copilot Cowork](http://localhost:8000/copilot/?ui=cowork)

The static site can also be hosted from the repository root on GitHub Pages.
Use HTTPS or localhost for Live mode and camera access.

## Settings and live mode

The site opens without a PIN. Demo Mode does not request the camera or
call Foundry. The Photo Studio preview and animation default to the image set
by `SAMPLE_PHOTO_SOURCE` in `samples.js` (`samples\reference.png`). Time Travel
uses the portrait animation and the same **Biliyor muydun?** cards while
preparing the video. If you switch tabs during the final recording, it starts
recording again when you return, reusing the generated scenes and narration
without making new model calls.

To use your own reference photo at **Step 3: Poz** only for **Coco Star** with
**Yılbaşı Kar Küresi** or **Minecraft Dünyası**, save one JPEG as
`samples\reference-cocostar.jpg`. Both selections use that photo in the
preview and following animation. All other selections, or a missing custom
file, use the default reference. The reference does not change the saved
results.

To customize the **Coco Star** demo results separately, save the finished JPEGs
(ideally 4:5) as `samples\photo-cocostar-snowglobe.jpg` for **Yılbaşı Kar Küresi**
and `samples\photo-cocostar-blocky.jpg` for **Minecraft Dünyası**. Demo Mode
shows the finished files without editing a selfie. A missing file leaves
that theme's existing demo in place, and other selections are unchanged.
These are static assets: anyone who can access a deployed site can open them.

To show a saved Lezzet 2.0 result instead of an illustration, put a JPEG
at `samples\invention-demo.jpg`. Both interfaces display it unchanged and
include it in the Samples gallery.

In **Settings → Connections**, enter your Foundry endpoint,
API key, and MAI image-edit deployment name. The lab and Time Travel also
use a text model deployment; live Time Travel needs a WebIQ key.

Select **Apply & Launch** and enter the fixed four-digit launch PIN **2760**.
The same PIN applies in Dark Kiosk, Copilot Chat, and Cowork. After a successful
launch, each new Settings visit in that tab also asks for the PIN. Reloading
(including Ctrl+Shift+R or Ctrl+F5) clears the connection secrets and lets you
open Settings without a PIN until you **Apply & Launch** again. This public code
is a local confirmation step, not authentication. Leave the SAS field blank
to launch without direct Blob QR sharing.

Use **Settings → General → Preferred Interface** to switch in the same tab.
Settings stays open and highlights the active interface. The classic kiosk
uses dark settings; Copilot uses the browser's system theme. Both
interfaces share the tab's in-memory connections; reloading or opening another
tab starts a new session. API keys and SAS URLs are not saved to browser storage,
page links, or output history. Do not commit credentials or local `.env` files.

## Photo and video QR sharing

In **Connections**, enter an HTTPS-only container SAS with **Create** permission
in **Azure Blob container SAS URL (optional, for QR generation)**. The Azure
container must already allow anonymous **Blob** reads. Set Blob CORS to allow
`PUT` from the exact site origin and the headers `content-type`, `if-none-match`,
`x-ms-blob-type`, `x-ms-blob-cache-control`, and `x-ms-version`.

**Apply & Launch** saves the keys and optional SAS for the current tab.
The SAS field is editable like the API key fields. Clear it and apply to
remove the grant from this tab. Updating only the SAS keeps the current result
available for sharing.

Photos and Time Travel videos (MP4 or WebM) use the same upload-only SAS and
CORS settings. A result is uploaded only after the visitor chooses to share
it from the kiosk's **Telefonuna al** card or the Copilot result. The QR opens
the unsigned Blob URL; it never includes the upload SAS. Anyone with the URL
can view the file while it is publicly available. Use an Azure lifecycle rule
to limit how long results are retained. The local Python server still supports
local preview and private photo sharing through `/s/`; it does not upload
videos. The old `/foto/` reader and Function are not required.

## Checks

Run `npm test` with Node.js 22+ for the local unit checks. No Foundry or Azure
credentials are needed.
