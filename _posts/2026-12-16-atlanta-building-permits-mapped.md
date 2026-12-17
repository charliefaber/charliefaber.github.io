---
layout: post
title: "27 years of Atlanta building permits, mapped"
date: 2026-12-16
excerpt: "Before Atlanta retired its old permit system, I saved 27 years of building permits and mapped them: the housing bust, the shift toward the BeltLine, and where teardowns cluster."
description: "An interactive map of every City of Atlanta building permit since 1999: where the city builds, rebuilds and repairs, and how that has moved."
---
Every new house, teardown, addition and water-heater swap in Atlanta starts with a building
permit. The city has issued more than 840,000 of them since 1999, and until this month they
all lived in an aging online system called Accela. In December 2026 the city moved to a new
permit system. Before the old one went dark, I saved a copy of its public records, every week
back to December 1999, and put them on a map.

<iframe class="embed-map" src="/atl-permits/?embed=1" title="Map of Atlanta building permits since 1999" loading="lazy"></iframe>

*Drag the slider to any month since 1999, or press ▶ to watch the years go by. Click any area
for its details. [Open the full map ↗](/atl-permits/)*

## What you're looking at

The map shows permits issued in the 12 months up to the date on the slider. The shading
shows where they concentrate, and darker means more. Zoom in and the grid cells get smaller, down
to a few blocks across. Three buttons switch what's shown:

- **Permits**: how many were issued.
- **Value ($)**: the declared cost of the work, in today's dollars.
- **Change**: each area's last 12 months compared with its own long-run average. Blue is
  busier than usual, orange quieter and purple marks places with little history. Places close to
  their usual level are left clear.

You can narrow it to one kind of work (new construction, demolition, renovation, additions,
trade work like plumbing and electrical) or switch from the grid to the city's neighborhoods.
How every number is calculated is on the [methodology page](/atl-permits/methodology.html).

## Four things the records show

- **The housing bust.** New-construction permits fell 85%, from 2,450 in 2006 to 375 in 2010,
  and didn't recover until 2021.
- **Building moved toward the BeltLine.** The busiest neighborhoods for new construction went
  from Princeton Lakes, North Buckhead and Pittsburgh in the 2000s to Old Fourth Ward, Midtown
  and Kirkwood in 2016–25.
- **West and southwest Atlanta grew fast after 2015.** Their share of the city's new
  construction rose from 8% in 2014 to about 41% in 2023–24.
- **Teardowns cluster.** Kirkwood, Morningside/Lenox Park and Midtown lead in demolitions
  followed by new construction on the same lot.

Permits show what was approved, not why. Pick **New** and slide through the years to see each
shift for yourself.

*West Atlanta here means Neighborhood Planning Units (NPUs) G, H, J, K and L; southwest Atlanta,
NPUs I, P, Q, R, S, T and X.*

## What to keep in mind

- **A permit isn't a finished building.** Some expire unused, and some work never gets one.
- **Dollar values are patchy.** Only about 4% of permits on the map list a value. Values are
  fairly complete for 2009–2014 and from late 2022, and mostly missing in between; the map
  hatches neighborhoods where they're thin.
- **The last year includes the system switch.** The latest 12 months show about 11% fewer
  permits than the year before, but part of that dip is the city's software change and its
  backlog, not construction. The timeline marks the period.
- **Dates are approximate for older records.** Where the exact issue date wasn't saved, the
  date in the city's search results stands in, which can shift a permit by a month or two.

## How it was made

The records come from the City of Atlanta's public permit search (about 1.4 million records,
saved week by week by a slow script that only read public pages) and the city's open-data portal,
which adds coordinates and some project values. Licenses, complaints and applications that
were never issued are left out. Each permit is placed on the map by its coordinates or its
address, sorted into a type, and counted by grid cell and neighborhood. Nothing on the map
identifies a person: residential addresses appear only as a block, and names and free-text
descriptions are never published.

The full methodology, with every rule and threshold, is on the
[methodology page](/atl-permits/methodology.html). The code for the archive, the data pipeline
and the map is on GitHub at
[charliefaber/atl-permit-heatmap](https://github.com/charliefaber/atl-permit-heatmap).

*Data through December 10, 2026. Sources: City of Atlanta (Accela Citizen Access, open data
portal, Department of City Planning GIS); US Census Bureau geocoder; US Bureau of Labor
Statistics; basemap © OpenStreetMap contributors via OpenFreeMap.*
