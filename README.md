# FactMatch

COMP3000 – Mohammad Khazaei  
Supervisor: Nancy Girdhar

## 1. Install the required software

- [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- [Git](https://git-scm.com/downloads)

Open Docker Desktop and make sure it is running. On Windows, open PowerShell or Git Bash. On macOS or Linux, open a terminal.

## 2. Download the project

Run the following commands:

```bash
git clone https://github.com/mohdkhazaei/COMP3000.git
cd COMP3000
```

Run all the remaining commands from the COMP3000 folder.

## 3. Add the API keys

If you have been provided with a `.env` file, place it inside the COMP3000 folder, next to `compose.yaml`, and skip to step 4.

Otherwise, obtain API keys from [Google AI Studio](https://aistudio.google.com/api-keys) and the [Exa dashboard](https://dashboard.exa.ai/). Create a file named `.env` (not `.env.txt`) in the COMP3000 folder containing:

```env
GEMINI_API_KEY=your_gemini_key_here
EXA_API_KEY=your_exa_key_here
```

Replace the placeholders with your keys and save the file. Do not upload the `.env` file to GitHub.

## 4. Run the project

```bash
docker compose up -d --build
```

Once the build finishes, check that the services are running:

```bash
docker compose ps
```

The `app-api`, `content` and `verification` services should all be healthy. If they are still starting, run the status command again shortly.

## 5. Test the endpoints

Copy and run each command separately. Only the App API is exposed directly to your computer, so the Content and Verification endpoints are tested from inside the App API container.

### Health checks

These tests check that all three microservices are running and responding to HTTP requests. The Content and Verification checks also confirm that the containers can communicate through Docker’s internal network.

App API: open [http://localhost:3000/health](http://localhost:3000/health) in your browser.

Content service:

```bash
docker compose exec app-api node -e "fetch('http://content:3001/health').then(r=>r.json()).then(console.log)"
```

Verification service:

```bash
docker compose exec app-api node -e "fetch('http://verification:3002/health').then(r=>r.json()).then(console.log)"
```

Each should return its service name and a status of `ok`.

### Extract claims from text

This sends a sentence containing two factual claims to the Content service. Gemini 3.5 Flash-Lite should separate them into individual claims so the user can choose which ones to check. It extracts the claims without trying to decide whether they are true or false.

```bash
docker compose exec app-api node -e "fetch('http://content:3001/internal/prepare',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'text',value:process.argv[1]})}).then(async r=>console.log(r.status,JSON.stringify(await r.json(),null,2)))" 'Bus trips rose by 20% in 2025 but fares fell from £3 to £2.'
```

Expected: `200` and two separate claims, one about bus trips increasing by 20% in 2025 and another about fares falling from £3 to £2.

Replace the text at the end of the command with any statement or paragraph.

### Extract claims from a news article

This tests web scraping. The Content service downloads the webpage, extracts the readable article and its details using jsdom and Mozilla Readability, then sends only the headline to Gemini for claim extraction. Only the headline is segmented to avoid overwhelming the user with claims from the entire article.

```bash
docker compose exec app-api node -e "fetch('http://content:3001/internal/prepare',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'url',value:process.argv[1]})}).then(async r=>console.log(r.status,JSON.stringify(await r.json(),null,2)))" 'https://www.bbc.co.uk/news/articles/c64gn0jqnp09o'
```

Expected: `200`, article details and claims extracted from the headline.

- Zero claims: `nextAction` is `verify` and the original headline is prepared for verification.
- One claim: `nextAction` is `verify` and the extracted claim is prepared for verification.
- Multiple claims: `nextAction` is `select` so the user can choose which claims to check.

These fields describe the next step; the verification model is not connected yet.

Replace the URL at the end of the command to test another article. If the website cannot be read, the service returns `422` and `PASTE_REQUIRED`.

### Search for evidence

This sends a factual claim to the Verification service, which searches the internet using the Exa Lite API. The aim is to see whether it finds relevant sources that could support or contradict the claim. For this example, look for official population statistics from the Office for National Statistics (ONS).

```bash
docker compose exec app-api node -e "fetch('http://verification:3002/internal/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({claim:process.argv[1]})}).then(async r=>console.log(r.status,JSON.stringify(await r.json(),null,2)))" 'The UK population increased by 1% in 2025.'
```

Expected: `200` and up to five search results containing titles, URLs, available publication dates and text highlights.

Replace the claim at the end of the command to search for something else. The search endpoint retrieves potential evidence; it does not yet produce a fact-check verdict.

### Test invalid input and URL protection

**Empty text**

Checks that the Content service rejects an empty submission instead of making an unnecessary Gemini API call.

Expected: `400`.

```bash
docker compose exec app-api node -e "fetch('http://content:3001/internal/prepare',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'text',value:''})}).then(async r=>console.log(r.status,await r.json()))"
```

**Unsafe URL**

Checks that the article scraper rejects a localhost address instead of allowing a user to make it access an internal service. This tests one of the protections against Server-Side Request Forgery (SSRF).

Expected: `400` and `INVALID_OR_UNSAFE_URL`.

```bash
docker compose exec app-api node -e "fetch('http://content:3001/internal/prepare',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'url',value:'http://127.0.0.1:3001/health'})}).then(async r=>console.log(r.status,await r.json()))"
```

**Empty search**

Checks that the Verification service rejects an empty claim before making a request to Exa.

Expected: `400`.

```bash
docker compose exec app-api node -e "fetch('http://verification:3002/internal/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({claim:''})}).then(async r=>console.log(r.status,await r.json()))"
```

## 6. Stop the project

To view the service logs if a request fails:

```bash
docker compose logs --tail=50 content verification
```

To stop the containers when finished:

```bash
docker compose down
```
