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

The map shows permits issued in the 12 months up to the date on the slider. Zoomed out, the
shading shows where they concentrate. Zoom in and it turns into circles, one per small grid
cell, sized by the number of permits. Three buttons switch what's shown:

- **Permits**: how many were issued.
- **Value ($)**: the declared cost of the work, in today's dollars.
- **Change**: each area's last 12 months compared with its own long-run average. Blue is
  busier than usual, orange quieter.

You can narrow it to one kind of work (new construction, demolition, renovation, additions,
trade work like plumbing and electrical) or switch from the grid to the city's neighborhoods.
How every number is calculated is on the [methodology page](/atl-permits/methodology.html).

## Three things the records show

**The housing bust is unmistakable.** In 2006 the city issued 2,450 permits for new
construction. By 2010 it issued 375, a drop of 85%. Overall permitting fell by about half,
from roughly 41,000 permits a year in 2005–06 to around 21,000 in 2010–11. New construction
didn't return to its old pace until 2021, when it reached 2,089.

**The building moved.** From 2000 to 2007, the neighborhoods with the most new-construction
permits were Princeton Lakes, North Buckhead, Pittsburgh, Hills Park and Midtown: a mix of
new subdivisions on the southwest side, Buckhead and in-town infill. From 2016 to 2025 the
list reads Old Fourth Ward, Midtown, Kirkwood, Morningside/Lenox Park, Chosewood Park and
Reynoldstown, almost all of them along the eastern and southern arcs of the BeltLine. Within
half a mile of the BeltLine's route, built and planned, the share of the city's new
construction rose from 25% in 2000–07 to 32% in 2016–25.

**Teardowns cluster.** The map flags a demolition followed by new construction on the same lot
within three years. Since 2010, Kirkwood leads with 356, followed by Morningside/Lenox Park
(289), Midtown (234), Reynoldstown (200), Old Fourth Ward (185) and Grant Park (166). Pick
**New** and **Demolition** together on the map and play through the 2010s to watch it spread.

None of this says why. Permits record what owners applied for and the city approved; they
don't explain the market behind them. But they're a precise, street-level record of where
the city has been rebuilt.

## What to keep in mind

- **A permit isn't a finished building.** Some expire unused, and some work never gets one.
- **Dollar values are patchy.** Only about 4% of permits on the map list a value. Values are
  fairly complete for 2009–2014 and from late 2022, and mostly missing in between; the map
  hatches areas where they're thin.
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
[methodology page](/atl-permits/methodology.html).

*Data through December 10, 2026. Sources: City of Atlanta (Accela Citizen Access, open data
portal, Department of City Planning GIS); US Census Bureau geocoder; US Bureau of Labor
Statistics; basemap © OpenStreetMap contributors via OpenFreeMap.*
