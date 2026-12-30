# Artify

A local creative studio with account-based galleries, an OpenAI image generation and editing integration, a canvas editor, and portable imports and exports.

## Start

Install Node.js 22.13 or newer. The app uses built-in Node modules and needs no package installation.

In PowerShell, from this folder:

```powershell
$env:OPENAI_API_KEY = Read-Host "OpenAI API key" -MaskInput
node server.mjs
```

Open http://localhost:3000. Create an Artify account to save projects. The API key stays on the server. You can start without a key to use the editor, imports, exports and gallery. Generation requires a valid key with image model access and available API billing. A ChatGPT subscription does not automatically supply an API key or API credits. See https://developers.openai.com/api/docs/quickstart and https://developers.openai.com/api/docs/guides/image-generation.

The default image model is `gpt-image-2`. Set `OPENAI_IMAGE_MODEL` to a supported image model to change it. Requests use the Images API for generation and edits. Artify accounts are local accounts and do not sign in to ChatGPT or access ChatGPT chat history.

## Saving and moving work

Open a generated, imported or sample image in the editor. Apply adjustments or text, then save to the gallery. Open a gallery item to update it. Export PNG for a flattened image or a project file to move the image, title and prompt to another Artify workspace. Import supports PNG, JPEG, WebP and Artify project JSON files. Edits are applied when you press Apply changes.

Data is stored in `.artify-data/artify.sqlite` by default. Set `ARTIFY_DATA_DIR` to use another directory. For backups, stop the server and copy the entire data directory. Keep backups private because they contain account details and artwork. Passwords are salted and hashed. There is no email verification or password recovery service in this local version.

## Deployment

The server binds to 127.0.0.1 by default. This is a local-first application. For internet deployment, configure a trusted HTTPS reverse proxy, secure cookies (`ARTIFY_SECURE_COOKIE=1`), an allowed hostname (`ARTIFY_HOSTNAME`), appropriate binding (`ARTIFY_BIND`), persistent protected storage, and operational monitoring. Add email verification, recovery, abuse controls and a managed backup strategy before offering public registration. API requests incur charges on the configured OpenAI project. Generation is limited to 12 requests per account per hour in the running server.

Set `PORT` to change the listening port. Run `node --test server.test.mjs` to check the local API.
