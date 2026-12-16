# footystats-mcp

Schlanker MCP-Server (Streamable HTTP, zustandslos) für die FootyStats-API – als Custom Connector für claude.ai.

Tools: `fs_spiele_tag`, `fs_spiel`, `fs_team_form`, `fs_liga_schnitt`, `fs_tabelle`, `fs_ligen`.

## Render
- Runtime Node, Build `npm install`, Start `node server.mjs`, Instance Free, Region Frankfurt
- Umgebungsvariablen: `FOOTYSTATS_KEY` (API-Key, nur hier hinterlegen), `MCP_PATH` (geheimer Pfad, z. B. `/mcp-xxxxxxxx`)
- Connector-URL in claude.ai: `https://<dienst>.onrender.com<MCP_PATH>`
- Statusseite: `/health`
