var AscenraConnector = (function () {
  function userError(message) {
    var error = new Error(message);
    error.userSafe = true;
    return error;
  }

  function assertHttpsUrl(value) {
    var url = String(value || "").trim();
    if (!url) {
      throw userError("Enter an HTTPS JSON URL, or set Source to Sample Ascenra data.");
    }
    if (!/^https:\/\/[^\s]+$/i.test(url)) {
      throw userError("Enter an HTTPS URL. HTTP and local addresses are not accepted.");
    }
    if (/^https:\/\/(localhost|127\.0\.0\.1|\[::1\])([\/:]|$)/i.test(url)) {
      throw userError("The connector can only fetch a public HTTPS URL.");
    }
    return url;
  }

  function readPath(payload, path) {
    if (!path) return payload;
    var current = payload;
    var parts = String(path).split(".");
    for (var i = 0; i < parts.length; i += 1) {
      if (current == null || typeof current !== "object") return undefined;
      current = current[parts[i]];
    }
    return current;
  }

  function extractRows(payload, rowsPath) {
    var target = readPath(payload, rowsPath);
    if (Array.isArray(target)) return target;
    if (target && typeof target === "object") {
      if (Array.isArray(target.rows)) return target.rows;
      if (Array.isArray(target.data)) return target.data;
      if (Array.isArray(target.items)) return target.items;
      if (Array.isArray(target.results)) return target.results;
      if (Array.isArray(target.records)) return target.records;
    }
    if (payload && typeof payload === "object") {
      if (Array.isArray(payload.rows)) return payload.rows;
      if (Array.isArray(payload.data)) return payload.data;
      if (Array.isArray(payload.items)) return payload.items;
      if (Array.isArray(payload.results)) return payload.results;
      if (Array.isArray(payload.records)) return payload.records;
    }
    throw userError("The response did not contain an array of rows. Set the row path, for example data.rows.");
  }

  function fieldName(name) {
    return String(name).replace(/[^A-Za-z0-9_]/g, "_").replace(/^([0-9])/, "_$1").slice(0, 64) || "field";
  }

  function flattenRow(row, prefix, out) {
    var target = out || {};
    if (!row || typeof row !== "object" || Array.isArray(row)) return target;
    Object.keys(row).forEach(function (key) {
      var path = prefix ? prefix + "_" + key : key;
      var value = row[key];
      if (value && typeof value === "object" && !Array.isArray(value)) {
        flattenRow(value, path, target);
        return;
      }
      if (Array.isArray(value)) {
        target[path] = value.map(function (item) {
          return item && typeof item === "object" ? JSON.stringify(item) : String(item);
        }).join(", ");
        return;
      }
      target[path] = value;
    });
    return target;
  }

  function normalizeRows(rows, flatten) {
    return (rows || []).map(function (row) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        return { value: row };
      }
      return flatten === false ? row : flattenRow(row);
    });
  }

  function inferType(value) {
    if (typeof value === "boolean") return "BOOLEAN";
    if (typeof value === "number" && isFinite(value)) return "NUMBER";
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return "YEAR_MONTH_DAY";
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/.test(value)) {
      return "YEAR_MONTH_DAY_SECOND";
    }
    return "STRING";
  }

  function inferSchema(rows) {
    var fields = [];
    var seen = {};
    var limit = Math.min(rows.length, 50);
    for (var i = 0; i < limit; i += 1) {
      var row = rows[i];
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      Object.keys(row).forEach(function (key) {
        var name = fieldName(key);
        if (seen[name]) return;
        var value = row[key];
        if (value != null && typeof value === "object") return;
        var dataType = inferType(value);
        seen[name] = true;
        fields.push({
          name: name,
          label: key,
          dataType: dataType,
          semantics: { conceptType: dataType === "NUMBER" ? "METRIC" : "DIMENSION" },
          sourceKey: key
        });
      });
    }
    if (!fields.length) throw userError("No scalar fields were found in the first rows.");
    return fields;
  }

  function pad(value) {
    return value < 10 ? "0" + value : String(value);
  }

  function toDateTime(value) {
    var text = String(value);
    var match = text.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (match) return match[1] + match[2] + match[3] + match[4] + match[5] + (match[6] || "00");
    var date = new Date(text);
    if (isNaN(date.getTime())) return "";
    return String(date.getUTCFullYear()) + pad(date.getUTCMonth() + 1) + pad(date.getUTCDate()) +
      pad(date.getUTCHours()) + pad(date.getUTCMinutes()) + pad(date.getUTCSeconds());
  }

  function cell(value, dataType) {
    if (value == null) return dataType === "NUMBER" ? 0 : "";
    if (dataType === "NUMBER") {
      var number = Number(value);
      return isFinite(number) ? number : 0;
    }
    if (dataType === "BOOLEAN") return value === true || value === "true";
    if (dataType === "YEAR_MONTH_DAY") return String(value).replace(/-/g, "").slice(0, 8);
    if (dataType === "YEAR_MONTH_DAY_SECOND") return toDateTime(value);
    return String(value);
  }

  function matchesFilter(rowValue, filter) {
    var values = filter.values || [];
    var text = rowValue == null ? "" : String(rowValue);
    var operator = filter.operator || "EQUALS";
    if (operator === "EQUALS") return values.indexOf(text) !== -1;
    if (operator === "CONTAINS") return values.some(function (value) { return text.indexOf(value) !== -1; });
    if (operator === "REGEXP_PARTIAL_MATCH") return values.some(function (value) { return new RegExp(value).test(text); });
    if (operator === "IS_NULL") return rowValue == null || text === "";
    if (operator === "BETWEEN" && values.length >= 2) return text >= values[0] && text <= values[1];
    if (operator === "IN_LIST") return values.indexOf(text) !== -1;
    if (operator === "NUMERIC_GREATER_THAN") return Number(text) > Number(values[0]);
    if (operator === "NUMERIC_GREATER_THAN_OR_EQUAL") return Number(text) >= Number(values[0]);
    if (operator === "NUMERIC_LESS_THAN") return Number(text) < Number(values[0]);
    if (operator === "NUMERIC_LESS_THAN_OR_EQUAL") return Number(text) <= Number(values[0]);
    return true;
  }

  function applyFilters(rows, schema, filters) {
    if (!filters || !filters.length) return { rows: rows, filtersApplied: true };
    var byName = {};
    schema.forEach(function (field) { byName[field.name] = field; });
    var filtered = rows.filter(function (row) {
      return filters.every(function (group) {
        return group.some(function (filter) {
          var field = byName[filter.fieldName];
          var key = field ? field.sourceKey || field.label || field.name : filter.fieldName;
          return matchesFilter(row[key], filter);
        });
      });
    });
    return { rows: filtered, filtersApplied: true };
  }

  function applyDateRange(rows, schema, dateRange) {
    if (!dateRange || !dateRange.startDate || !dateRange.endDate) return rows;
    var dateField = null;
    for (var i = 0; i < schema.length; i += 1) {
      if (schema[i].dataType === "YEAR_MONTH_DAY" || schema[i].dataType === "YEAR_MONTH_DAY_SECOND") {
        dateField = schema[i];
        break;
      }
    }
    if (!dateField) return rows;
    var start = String(dateRange.startDate).replace(/-/g, "");
    var end = String(dateRange.endDate).replace(/-/g, "");
    return rows.filter(function (row) {
      var raw = row[dateField.sourceKey || dateField.label || dateField.name];
      var stamp = cell(raw, dateField.dataType);
      var day = String(stamp).slice(0, 8);
      return day >= start && day <= end;
    });
  }

  function buildResponse(rows, schema, requestedNames) {
    var byName = {};
    schema.forEach(function (field) { byName[field.name] = field; });
    var selected = requestedNames && requestedNames.length
      ? requestedNames.map(function (name) { return byName[name]; }).filter(Boolean)
      : schema.slice();
    return {
      schema: selected.map(function (field) {
        return {
          name: field.name,
          label: field.label,
          dataType: field.dataType,
          semantics: field.semantics
        };
      }),
      rows: rows.map(function (row) {
        return {
          values: selected.map(function (field) {
            return cell(row[field.sourceKey || field.label || field.name], field.dataType);
          })
        };
      })
    };
  }

  function applyUrlTokens(url, dateRange) {
    var next = String(url || "");
    var start = dateRange && dateRange.startDate ? dateRange.startDate : "";
    var end = dateRange && dateRange.endDate ? dateRange.endDate : "";
    return next.replace(/\{startDate\}/g, start).replace(/\{endDate\}/g, end);
  }

  function sampleRows() {
    var brands = [
      { brand: "Ascenra", channel: "TikTok", market: "ES" },
      { brand: "AscenraDS", channel: "Instagram", market: "US" },
      { brand: "BuyMyWishes", channel: "YouTube", market: "GB" },
      { brand: "Ascenra Jobs", channel: "LinkedIn", market: "ES" },
      { brand: "Ascenra Radio", channel: "YouTube", market: "US" }
    ];
    var rows = [];
    for (var day = 1; day <= 28; day += 1) {
      var date = "2026-12-" + (day < 10 ? "0" + day : String(day));
      for (var i = 0; i < brands.length; i += 1) {
        var item = brands[i];
        var sessions = 80 + day * 3 + i * 17;
        var orders = 4 + ((day + i) % 9);
        var revenue = orders * (18 + i * 7);
        var spend = 12 + i * 4 + (day % 5);
        rows.push({
          date: date,
          brand: item.brand,
          channel: item.channel,
          market: item.market,
          sessions: sessions,
          orders: orders,
          revenue: revenue,
          spend: spend,
          conversion_rate: Number((orders / sessions).toFixed(4))
        });
      }
    }
    return rows;
  }

  return {
    userError: userError,
    assertHttpsUrl: assertHttpsUrl,
    extractRows: extractRows,
    flattenRow: flattenRow,
    normalizeRows: normalizeRows,
    inferSchema: inferSchema,
    applyFilters: applyFilters,
    applyDateRange: applyDateRange,
    applyUrlTokens: applyUrlTokens,
    buildResponse: buildResponse,
    sampleRows: sampleRows
  };
})();

if (typeof module !== "undefined") module.exports = AscenraConnector;
