# Frontend

This package contains the Next.js application for the lead generator workspace.

## Scripts

```bash
npm run dev
npm run build
npm run start
npm run lint
```

## Environment variables

- `NEXT_PUBLIC_API_URL` - browser API base URL
- `API_INTERNAL_URL` - optional server-side API base URL in Docker
- `NEXT_PUBLIC_MAX_PERSONAS` - maximum number of personas users can create or keep editing in the UI

## Notes

- The main workflow lives in `src/app/generate-leads-form.tsx`.
- The interactive dotted/warped background lives in `src/components/interactive-background.tsx`.
- Lead inventory and email draft review live in `src/app/leads-table.tsx`.
- The lead generation form has required product targeting fields and optional commercial fields used by backend email draft reasoning.
- The Next config sets `turbopack.root` to the frontend directory to avoid workspace-root warnings in repos with multiple lockfiles.
- For full setup instructions, see the root [Setup guide](../SETUP.md).
- For the project overview, see the root [README](../README.md).
