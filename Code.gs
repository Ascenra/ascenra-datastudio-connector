function getAuthType() {
  var cc = DataStudioApp.createCommunityConnector();
  return cc.newAuthTypeResponse()
    .setAuthType(cc.AuthType.NONE)
    .build();
}

function isAdminUser() {
  return true;
}

function getConfig() {
  var cc = DataStudioApp.createCommunityConnector();
  var config = cc.getConfig();
  config.newInfo()
    .setId("intro")
    .setText("Use Sample Ascenra data, connect the Ascenra Controller feed, or read a public HTTPS JSON API. An API key is optional.");
  config.newSelectSingle()
    .setId("source")
    .setName("Source")
    .setHelpText("Sample data works without a URL. Controller reads the live Ascenra feed. Custom JSON fetches the URL you enter.")
    .addOption(config.newOptionBuilder().setLabel("Sample Ascenra data").setValue("sample"))
    .addOption(config.newOptionBuilder().setLabel("Ascenra Controller").setValue("controller"))
    .addOption(config.newOptionBuilder().setLabel("Custom HTTPS JSON").setValue("json"));
  config.newTextInput()
    .setId("dataUrl")
    .setName("HTTPS JSON URL")
    .setHelpText("Required for Custom HTTPS JSON. Controller uses the Ascenra feed URL if this is empty.")
    .setPlaceholder("https://teal-buffalo-332550.hostingersite.com/api/datastudio/feed")
    .setAllowOverride(true);
  config.newTextInput()
    .setId("rowsPath")
    .setName("Row path")
    .setHelpText("Optional. Example: data.rows")
    .setPlaceholder("data.rows")
    .setAllowOverride(true);
  config.newSelectSingle()
    .setId("authMode")
    .setName("API authentication")
    .setHelpText("Leave as None for public JSON.")
    .setAllowOverride(true)
    .addOption(config.newOptionBuilder().setLabel("None").setValue("none"))
    .addOption(config.newOptionBuilder().setLabel("Bearer token").setValue("bearer"))
    .addOption(config.newOptionBuilder().setLabel("Custom header").setValue("header"))
    .addOption(config.newOptionBuilder().setLabel("Query parameter").setValue("query"));
  config.newTextInput()
    .setId("apiKey")
    .setName("API key or token")
    .setHelpText("Optional. Used only when authentication is not None.")
    .setAllowOverride(true);
  config.newTextInput()
    .setId("authName")
    .setName("Header or query name")
    .setHelpText("Used for Custom header or Query parameter. Example: X-API-Key or api_key")
    .setPlaceholder("X-API-Key")
    .setAllowOverride(true);
  config.newCheckbox()
    .setId("flattenNested")
    .setName("Flatten nested objects")
    .setHelpText("Turn nested JSON objects into fields such as customer_email.");
  config.newSelectSingle()
    .setId("cacheSeconds")
    .setName("Cache")
    .setHelpText("Reuse a successful API response for this long.")
    .addOption(config.newOptionBuilder().setLabel("No cache").setValue("0"))
    .addOption(config.newOptionBuilder().setLabel("1 minute").setValue("60"))
    .addOption(config.newOptionBuilder().setLabel("5 minutes").setValue("300"))
    .addOption(config.newOptionBuilder().setLabel("15 minutes").setValue("900"));
  config.setDateRangeRequired(false);
  return config.build();
}

function getSchema(request) {
  try {
    var rows = fetchRows_(request);
    var schema = AscenraConnector.inferSchema(rows);
    console.log("getSchema rows=" + rows.length + " fields=" + schema.length);
    return { schema: toFields_(schema).build() };
  } catch (error) {
    throwUserError_(error);
  }
}

function getData(request) {
  try {
    var rows = fetchRows_(request);
    var schema = AscenraConnector.inferSchema(rows);
    var ranged = AscenraConnector.applyDateRange(rows, schema, request.dateRange);
    var filtered = AscenraConnector.applyFilters(ranged, schema, request.dimensionsFilters);
    var names = (request.fields || []).map(function (field) { return field.name; });
    var response = AscenraConnector.buildResponse(filtered.rows, schema, names);
    response.schema = fieldsForNames_(schema, names).build();
    response.filtersApplied = filtered.filtersApplied;
    console.log("getData rows=" + response.rows.length);
    return response;
  } catch (error) {
    throwUserError_(error);
  }
}

function toFields_(schema) {
  var cc = DataStudioApp.createCommunityConnector();
  var fields = cc.getFields();
  var types = cc.FieldType;
  schema.forEach(function (field) {
    var metric = field.semantics && field.semantics.conceptType === "METRIC";
    var builder = metric ? fields.newMetric() : fields.newDimension();
    var typeName = field.dataType === "STRING" ? "TEXT" : field.dataType;
    if (field.name === "conversion_rate") typeName = "PERCENT";
    if (field.name === "revenue" || field.name === "spend" || field.name === "aov" || field.name === "cpa") {
      typeName = types.CURRENCY_EUR ? "CURRENCY_EUR" : typeName;
    }
    builder.setId(field.name).setName(field.label || field.name).setType(types[typeName] || types.TEXT);
    if (metric) {
      var avgField = field.name === "conversion_rate" || field.name === "roas" || field.name === "aov" || field.name === "cpa";
      builder.setAggregation(avgField ? cc.AggregationType.AVG : cc.AggregationType.SUM);
    }
  });
  return fields;
}

function fieldsForNames_(schema, names) {
  var byName = {};
  schema.forEach(function (field) { byName[field.name] = field; });
  var ordered = names && names.length
    ? names.map(function (name) { return byName[name]; }).filter(Boolean)
    : schema;
  return toFields_(ordered);
}

function fetchRows_(request) {
  var config = (request && request.configParams) || {};
  var source = config.source || "sample";
  if (source !== "json" && source !== "controller") {
    return AscenraConnector.normalizeRows(AscenraConnector.sampleRows(), true);
  }

  var dataUrl = config.dataUrl;
  if (source === "controller" && !String(dataUrl || "").trim()) {
    dataUrl = "https://teal-buffalo-332550.hostingersite.com/api/datastudio/feed";
  }
  if (source === "controller") {
    config.rowsPath = config.rowsPath || "rows";
    if (!config.authMode || config.authMode === "none") {
      config.authMode = "query";
      config.authName = config.authName || "key";
    }
  }
  var url = AscenraConnector.applyUrlTokens(
    AscenraConnector.assertHttpsUrl(dataUrl),
    request && request.dateRange
  );
  var cacheSeconds = Number(config.cacheSeconds || 300);
  var cacheKey = cacheKey_(url, config);
  if (cacheSeconds > 0) {
    var cached = CacheService.getUserCache().get(cacheKey);
    if (cached) return JSON.parse(cached);
  }

  var response = fetchWithRetry_(url, config);
  var status = response.getResponseCode();
  if (status === 401 || status === 403) {
    throw AscenraConnector.userError("The API rejected the key or token.");
  }
  if (status < 200 || status >= 300) {
    throw AscenraConnector.userError("The API returned HTTP " + status + ".");
  }
  var payload;
  try {
    payload = JSON.parse(response.getContentText());
  } catch (error) {
    throw AscenraConnector.userError("The API did not return JSON.");
  }
  var flatten = source === "controller" ? false : (config.flattenNested !== false && config.flattenNested !== "false");
  var rows = AscenraConnector.normalizeRows(
    AscenraConnector.extractRows(payload, config.rowsPath),
    flatten
  );
  if (rows.length > 20000) rows = rows.slice(0, 20000);
  if (cacheSeconds > 0) {
    try {
      CacheService.getUserCache().put(cacheKey, JSON.stringify(rows), Math.min(cacheSeconds, 21600));
    } catch (error) {
      // Cache is optional. A large payload can skip caching and still return rows.
    }
  }
  return rows;
}

function fetchWithRetry_(url, config) {
  var options = {
    method: "get",
    muteHttpExceptions: true,
    headers: { Accept: "application/json" }
  };
  var authMode = config.authMode || "none";
  var key = String(config.apiKey || "").trim();
  var authName = String(config.authName || "").trim();
  if (authMode !== "none" && !key) {
    throw AscenraConnector.userError("Enter the API key or token, or set authentication to None.");
  }
  if (authMode === "bearer") options.headers.Authorization = "Bearer " + key;
  if (authMode === "header") options.headers[authName || "X-API-Key"] = key;
  if (authMode === "query") {
    url += (url.indexOf("?") === -1 ? "?" : "&") + encodeURIComponent(authName || "api_key") + "=" + encodeURIComponent(key);
  }

  var lastError = null;
  for (var attempt = 0; attempt < 3; attempt += 1) {
    try {
      var response = UrlFetchApp.fetch(url, options);
      var status = response.getResponseCode();
      if (status === 429 || status >= 500) {
        lastError = AscenraConnector.userError("The API returned HTTP " + status + ".");
        Utilities.sleep(400 * (attempt + 1));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      Utilities.sleep(400 * (attempt + 1));
    }
  }
  throw lastError || AscenraConnector.userError("The API request failed.");
}

function cacheKey_(url, config) {
  var raw = [url, config.rowsPath || "", config.authMode || "none", config.authName || "", config.apiKey || ""].join("|");
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw);
  return digest.map(function (byte) {
    var value = (byte < 0 ? byte + 256 : byte).toString(16);
    return value.length === 1 ? "0" + value : value;
  }).join("");
}

function throwUserError_(error) {
  var message = error && error.message ? String(error.message) : "The connector could not load data.";
  DataStudioApp.createCommunityConnector()
    .newUserError()
    .setText(message)
    .setDebugText(error && error.stack ? String(error.stack) : message)
    .throwException();
}
