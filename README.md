# Project Activity Sort (`bb-plugin-project-activity-sort`)

A BB plugin that sorts sidebar projects by latest thread activity and opens the latest thread when you click a project title.

## Features

- **Auto-sort projects by activity**: Moves a project to the top of the sidebar list (below `Pinned`) when a thread updates or when you create a new project.
- **Click project title to open latest thread**: Click a project title in the sidebar to open its first active thread. Click the chevron icon to expand or collapse the project as usual.
- **Manual re-sort command**: Run `bb project-activity-sort sort` to sort all projects by latest activity.

## Installation

Install directly from GitHub:

```sh
bb plugin install git:https://github.com/sbrin/bb-plugin-project-activity-sort
```

## Settings

Open **Settings → Plugins → Project Activity Sort** to turn each feature on or off:

- `autoSortProjects` (default: `true`) — Automatically move active projects to the top of the sidebar.
- `openLatestThreadOnTitleClick` (default: `true`) — Open the latest thread when you click a project title.

## Development

```sh
npm install
npx tsc --noEmit
bb plugin build
bb plugin install .
```
