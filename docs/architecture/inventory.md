# Hardware and software inventory

What each laptop is and what is installed on it, shown on the device page and searchable across the organization (Programs in the navigation).

## Collection

`agent/src/inventory.rs` runs one PowerShell command (hidden window, 90 s limit, killed if it overruns) that reads WMI (`Win32_ComputerSystem`, `Win32_BIOS`, `Win32_OperatingSystem`, `Win32_Processor`, `Win32_DiskDrive`) and the registry's Uninstall lists (64-bit and 32-bit, skipping system components and updates). It sends the result as `inventory:report` when the agent connects and once a day after. Needs agent 0.2.0 or newer.

## Storage

The backend validates the report as untrusted input (length limits, at most 5000 programs) and replaces the device's rows in one transaction: `device_inventory` (one row per device) and `installed_programs` (one per program, de-duplicated). Both tie to the device with the same `(id, orgId)` key as events and commands, so a row can never belong to another organization, and both are removed with the device.

## API

- `GET /api/orgs/:orgId/devices/:deviceId/inventory` - the device's hardware and programs, or `null` before its first report.
- `GET /api/orgs/:orgId/programs?q=chrome` - installed programs whose name contains the text (at least two letters), each name and version once with the laptops that have it. Read-only, so `devices:view` (every member) is enough.

## Not here

The serial number is an identifier an organization may want private from some members; for now every member who can see the device sees it. No history: only the latest report is kept.
