# CFH Map Kit

**Maps for everyone, including AI.** CFH Map Kit is the open side of [MapForHuman](https://mapforhuman.codefromhome.com/), a community-supported map platform built by Code From Home and focused on the Seattle area.

| Folder | What it is | Status |
| --- | --- | --- |
| [`site/`](site/) | The showcase page at **maps.codefromhome.com**. It shows live 3D trip planning, the system's running cost and the funding it has received. | In progress |
| [`mcp/`](mcp/) | An MCP server that lets AI agents search places, plan trips and show an interactive map in the chat | Planned |
| [`sdk/`](sdk/) | A web SDK for embedding MapForHuman maps | Planned |

## Using the hosted map service

The MCP server and SDK call the hosted MapForHuman service, which needs an API key.

- **Trial keys** are free, with one key per verified email. They have daily usage limits and an expiry date. Request one on the showcase page.
- **Sponsors** can get higher, still capped, limits.
- Keys, quotas and accounts are managed by the MapForHuman service. They are not part of this repository.

Coverage is the Seattle area: a 50-mile circle for routing. When no route exists you get a clear error, never a made-up straight line. Directions guide you in the browser while it is open. They are not native, background or offline navigation.

## Supporting the project

MapForHuman runs on a small, fixed monthly budget, and the showcase page shows its real running cost.

- **Patreon:** link coming soon. Patreon handles all payments.
- **Sponsor space:** send an enquiry from the showcase page.

Support is not an investment and is not tax-deductible.

## Data and attribution

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the ODbL. Basemap preparation by [Protomaps](https://github.com/protomaps/basemaps), with [Natural Earth](https://www.naturalearthdata.com/) for world features. Transit schedules and live updates come from the regional agencies' published GTFS feeds. Each map view shows attribution for the data it uses, and apps built with this kit must keep it visible.

## Licence

Code is released under the [MIT License](LICENSE). Map data keeps its own licences, as listed above.
