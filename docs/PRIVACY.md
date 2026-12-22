# Sapifortis Browser privacy policy

This notice describes the Windows Full build of Sapifortis Browser 1.2.4. Websites, extensions and external clients have their own privacy practices. A network service can receive your IP address, the time of a request and information needed to answer it.

## Browser identification

On ordinary web requests, the User-Agent header keeps the Sapifortis and Chromium versions and omits the Electron framework token. ChatGPT document navigation keeps the original header. JavaScript can still read the runtime-provided identity. This compatibility policy runs locally without a remote rules service.

## Local HTML documents

Opening an HTML file creates a temporary session for that document. The address bar shows the file URL. The document runs without Node.js, the regular profile’s cookies, password autofill or browser extensions. It can load supported assets from its folder and subfolders. Local tabs are excluded from browsing history, session recovery and device sync. The Windows installer adds an Open with option for .html and .htm files and leaves your default browser selection in place.

## Data on this computer

Your browser profile can contain history, bookmarks, site data, settings, downloads, notes, saved research and recovery records. Anyone with access to an exported file or a saved PDF may be able to read it. Keep copies in a location you control. Private and isolated tabs are excluded from saved session recovery. Private browsing cannot hide traffic from a website or network operator.

Bilgeulak processes supported commands using local model and translation files. The offline translator processes text on the device. Opening a web page, following a link or using an online service can still make network requests. The bundled model does not require a cloud inference account.

Local AI runs optional chat models on this computer. Ordinary chats are encrypted using Windows storage protection and saved by browser profile. Temporary chats stay out of saved history. Remove a conversation from Chat history to delete its record. An exported Markdown file is readable text and remains separate. Page, selection and PDF actions put text in a draft for review before sending it to the local model.

## When data leaves the device

| Feature | Request and control |
| --- | --- |
| Browsing and search | Sites receive requests for pages and their embedded resources. Your selected search provider receives queries. Review site permissions and your search and DNS settings before browsing. |
| Local AI model catalog | Searching for models and verifying publisher entries contact Hugging Face. Downloads contact the publisher and supported file hosts. Local inference does not send prompts to those services. |
| Research | Online searches can send terms and publication identifiers to [NCBI / PubMed](https://www.ncbi.nlm.nih.gov/home/about/policies/), [Europe PMC at EMBL-EBI](https://www.ebi.ac.uk/data-protection/privacy-notice/) or [Crossref](https://www.crossref.org/operations-and-sustainability/privacy/). Use local notes instead when queries are sensitive. |
| Connected widgets | Weather can send place names or coordinates to [Open-Meteo](https://open-meteo.com/en/terms). Market widgets can send symbols or price requests to [Yahoo](https://legal.yahoo.com/us/en/yahoo/privacy/index.html) and [Gold API](https://gold-api.com/privacy). Enabled widgets may refresh automatically. Remove unwanted widgets from the start page. |
| Updates, downloads and extensions | Checking for updates contacts [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). Retrieving extensions or language files can contact [Google](https://policies.google.com/privacy), [Mozilla](https://www.mozilla.org/privacy/) or the selected download origin. Extensions can access information allowed by their permissions. Review permissions before enabling them. |
| Agent Control | A paired client may receive information you authorize, including selected page content. An external client may use a remote service. Check the client’s policy before granting access. Disable access or disconnect it when finished. |

## Your choices

Review permissions and clear unwanted history and site data in the browser. Delete exported documents and backups separately. Clearing local data does not delete records held by external services. Their policies govern retention and requests to access or remove data.

For privacy questions, contact [Sarper Hikmet Taze](https://github.com/sarpertaze) through a private channel. Follow the [security guidance](../SECURITY.md) for suspected vulnerabilities. Do not post sensitive browsing data in public issues.


## Profile archives

A manual archive can include passwords and form information after Windows verification. These categories and selected PDFs are excluded from automatic local copies. Remembering an archive password is optional and uses Windows-protected storage. A desktop cloud client may transfer a file saved in its folder. Keep your archive password separate from the file.
