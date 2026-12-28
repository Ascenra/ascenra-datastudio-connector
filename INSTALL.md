# Install Ascenra Custom API on Data Studio

This is a Community Connector. Data Studio installs it from a Deployment ID. The ID is created in Google Apps Script. It is not created by the MCP server.

## Deploy

1. Open [Google Apps Script](https://script.google.com/home) with the Google account that should own the connector.
2. Create a new project named `Ascenra Custom API`.
3. Replace the default `Code.gs` with `Code.gs` from this folder.
4. Add a script file named `connector-core` and paste `connector-core.js`.
5. Open Project Settings, enable **Show "appsscript.json" manifest file in editor**, and replace the manifest with `appsscript.json`.
6. Click **Deploy > Test deployments**.
7. Copy the **Head Deployment ID**.

## Add it on datastudio.google.com

1. Open [Data Studio](https://datastudio.google.com/) with the same Google account that owns the connector.
2. Create a data source and choose **Build your own** community connector, or open the connector install screen that asks for a Deployment ID.
3. Paste the Head Deployment ID and click **Validate**.
4. Authorise the connector when Google asks.
5. Leave **Source** on **Sample Ascenra data** to connect immediately, choose **Ascenra Controller** and enter the Data Studio key, or choose **Custom HTTPS JSON** and enter the URL.
6. If the rows are nested, enter the row path, for example `data.rows`.
7. Connect the data source and build the report.

The JSON must be an array of objects, or an object containing `rows`, `data`, `items`, `results`, or `records`. Nested objects can be flattened. An API key is optional.

## AI Insights element

Data Studio can embed the Controller AI page:

`https://ascenra.github.io/ascenra-datastudio-connector/insight.html?key=YOUR_DATASTUDIO_KEY`

That page calls the public Controller. FreeLLM routes, Gemini, and Groq stay on the Controller. The Data Studio report does not hold those model keys.

Controller fallback page:

`https://teal-buffalo-332550.hostingersite.com/datastudio?key=YOUR_DATASTUDIO_KEY`

Use the Head Deployment ID only while testing. For a stable install, create a versioned deployment and use that Deployment ID.

## What this connector does

It can return sample Ascenra rows, or fetch the URL you enter and return those rows to Data Studio. It does not read Looker Studio reports, and it does not replace the Ascenra Data Studio MCP.
