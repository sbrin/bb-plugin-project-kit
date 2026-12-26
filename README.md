# Project Kit (`bb-plugin-project-kit`)

A BB plugin that keeps the sidebar organized and links each BB project to its Tasks board. Previously named Project Activity Sort.

## Features

- **Auto-sort projects by activity**: Moves a project to the top of the sidebar list (below `Pinned`) when a thread updates or when you create a new project.
- **Click project title to open latest thread**: Click a project title in the sidebar to open its first active thread. Click the chevron icon to expand or collapse the project as usual.
- **Tasks button in every project header**: Hover a project row in the sidebar to reveal a kanban button left of the **New thread** button. It opens the built-in Tasks section in a board view for the Tasks project linked to this BB project.
- **Manual re-sort command**: Run `bb project-kit sort` to sort all projects by latest activity.

The Tasks button uses the link between a BB project (`proj_...`) and a Tasks tracker project. If the current BB project has no linked tracker project, the button opens the Tasks section and shows a hint with the command to link one:

```sh
bb tasks project update <PREFIX> --link-bb-project <proj_id>
```

## Installation

Install directly from GitHub:

```sh
bb plugin install git:https://github.com/sbrin/bb-plugin-project-kit
```

## Settings

Open **Settings → Plugins → Project Kit** to turn each feature on or off:

- `autoSortProjects` (default: `true`) — Automatically move active projects to the top of the sidebar.
- `openLatestThreadOnTitleClick` (default: `true`) — Open the latest thread when you click a project title.

## Development

```sh
npm install
npx tsc --noEmit
bb plugin build
bb plugin install .
```
