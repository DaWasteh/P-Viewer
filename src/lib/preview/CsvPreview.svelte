<script lang="ts">
  import { rememberScroll } from "./scrollMemory";
  import { Hash, Search, Table2, WrapText, X } from "@lucide/svelte";
  import {
    delimiterLabel,
    parseCsv,
    queryCsvRows,
    type CsvDelimiterChoice,
    type CsvTable,
  } from "./csv";

  interface Props {
    content: string;
    fileName: string;
    fontSize?: number;
    theme?: "dark" | "light";
    scrollMemory?: { top: number };
  }

  let { content, fileName, fontSize = 14, theme = "dark", scrollMemory }: Props = $props();

  let table = $state<CsvTable | null>(null);
  let delimiterChoice = $state<CsvDelimiterChoice>("auto");
  let headerRow = $state(true);
  let showRowNumbers = $state(true);
  let wrapCells = $state(false);
  let filterText = $state("");
  let sortColumn = $state<number | null>(null);
  let sortDirection = $state<"asc" | "desc">("asc");

  const headerCells = $derived(table && headerRow ? table.rows[0] ?? [] : []);
  const bodyRows = $derived(table ? (headerRow ? table.rows.slice(1) : table.rows) : []);
  const visibleRows = $derived(
    queryCsvRows(bodyRows, {
      filter: filterText,
      sortColumn,
      sortDirection,
      numeric: sortColumn !== null ? Boolean(table?.numericColumns[sortColumn]) : false,
    }),
  );

  let hasRenderedOnce = false;
  let lastCsvKey = "";

  function applyCsv(source: string, choice: CsvDelimiterChoice, name: string): void {
    table = source.trim() ? parseCsv(source, choice, name) : null;
    if (table && sortColumn !== null && sortColumn >= table.columnCount) {
      sortColumn = null;
    }
  }

  $effect(() => {
    const source = content;
    const name = fileName;
    const choice = delimiterChoice;
    const key = `${name}:${choice}`;
    const immediate = !hasRenderedOnce || key !== lastCsvKey;
    hasRenderedOnce = true;
    lastCsvKey = key;
    if (immediate) {
      applyCsv(source, choice, name);
      return;
    }
    const timer = window.setTimeout(() => applyCsv(source, choice, name), 100);
    return () => window.clearTimeout(timer);
  });

  function toggleSort(column: number): void {
    if (sortColumn !== column) {
      sortColumn = column;
      sortDirection = "asc";
    } else if (sortDirection === "asc") {
      sortDirection = "desc";
    } else {
      sortColumn = null;
      sortDirection = "asc";
    }
  }

  function columnLabel(index: number): string {
    let label = "";
    let value = index;
    do {
      label = String.fromCharCode(65 + (value % 26)) + label;
      value = Math.floor(value / 26) - 1;
    } while (value >= 0);
    return label;
  }
</script>

<div class:light={theme === "light"} class:wrap-cells={wrapCells} class="csv-preview" style={`--csv-font-size: ${fontSize}px`}>
  <div class="csv-toolbar">
    <label>
      <span>Trennzeichen</span>
      <select bind:value={delimiterChoice}>
        <option value="auto">Automatisch{table ? ` · ${delimiterLabel(table.delimiter)}` : ""}</option>
        <option value=",">Komma</option>
        <option value=";">Semikolon</option>
        <option value={"\t"}>Tabulator</option>
        <option value="|">Pipe</option>
      </select>
    </label>
    <button class:active={headerRow} aria-pressed={headerRow} aria-label="Kopfzeile" title="Erste Zeile als Kopfzeile darstellen" onclick={() => (headerRow = !headerRow)}>
      <Table2 size={15} aria-hidden="true" />
      <span>Kopfzeile</span>
    </button>
    <button class:active={showRowNumbers} aria-pressed={showRowNumbers} aria-label="Zeilennummern" title="Zeilennummern ein-/ausblenden" onclick={() => (showRowNumbers = !showRowNumbers)}>
      <Hash size={15} aria-hidden="true" />
      <span>Zeilennummern</span>
    </button>
    <button class:active={wrapCells} aria-pressed={wrapCells} aria-label="Umbruch" title="Lange Zellinhalte umbrechen" onclick={() => (wrapCells = !wrapCells)}>
      <WrapText size={15} aria-hidden="true" />
      <span>Umbruch</span>
    </button>
    <div class="csv-filter">
      <Search size={12} aria-hidden="true" />
      <input
        type="text"
        bind:value={filterText}
        placeholder="Filtern …"
        aria-label="Tabelle filtern"
        spellcheck="false"
      />
      {#if filterText}
        <button class="filter-clear" aria-label="Filter zurücksetzen" title="Filter leeren" onclick={() => (filterText = "")}>
          <X size={12} aria-hidden="true" />
        </button>
      {/if}
    </div>
    {#if table}
      <span class="table-stats">
        {#if filterText.trim()}
          {visibleRows.length.toLocaleString("de-DE")} von {bodyRows.length.toLocaleString("de-DE")} Zeilen ·
        {:else}
          {table.totalRows.toLocaleString("de-DE")} {table.totalRows === 1 ? "Zeile" : "Zeilen"} ·
        {/if}
        {table.columnCount.toLocaleString("de-DE")} {table.columnCount === 1 ? "Spalte" : "Spalten"}
      </span>
    {/if}
  </div>

  <div class="csv-scroll" use:rememberScroll={scrollMemory}>
    {#if table?.warning}<div class="csv-notice" role="status">{table.warning}</div>{/if}
    {#if table && table.rows.length > 0}
      {#if table.truncatedRows || table.truncatedColumns}
        <div class="csv-notice" role="status">
          {#if table.truncatedRows}
            Es werden die ersten {table.rows.length.toLocaleString("de-DE")} Zeilen dargestellt; der Editor zeigt weiterhin die vollständige Datei.
          {/if}
          {#if table.truncatedColumns}
            Zeilen mit sehr vielen Spalten wurden gekürzt.
          {/if}
        </div>
      {/if}
      <table>
        <thead>
          <tr>
            {#if showRowNumbers}<th class="row-number" scope="col" aria-label="Zeile"></th>{/if}
            {#each { length: table.columnCount } as _, column}
              {@const headingText = headerRow ? (headerCells[column] ?? "") : columnLabel(column)}
              {@const activeSort = sortColumn === column}
              <th
                scope="col"
                class:numeric={table.numericColumns[column]}
                class:sorted={activeSort}
                aria-sort={activeSort ? (sortDirection === "asc" ? "ascending" : "descending") : "none"}
                title={headingText ? `${headingText} — Klicken zum Sortieren` : `Spalte ${columnLabel(column)} — Klicken zum Sortieren`}
              >
                <button
                  type="button"
                  class="sort-header"
                  class:numeric={table.numericColumns[column]}
                  onclick={() => toggleSort(column)}
                >
                  <span class="header-copy">
                    {#if headerRow}
                      <span class="header-text">{headerCells[column] ?? ""}</span>
                      <small>{columnLabel(column)}</small>
                    {:else}
                      <span class="header-text">{columnLabel(column)}</span>
                    {/if}
                  </span>
                  {#if activeSort}
                    <span class="sort-indicator" aria-hidden="true">{sortDirection === "asc" ? "▲" : "▼"}</span>
                  {/if}
                </button>
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each visibleRows as entry (entry.index)}
            <tr>
              {#if showRowNumbers}<td class="row-number">{entry.index + 1 + (headerRow ? 1 : 0)}</td>{/if}
              {#each { length: table.columnCount } as _, column}
                {@const cellValue = entry.cells[column] ?? ""}
                <td
                  class:numeric={table.numericColumns[column]}
                  class:empty={!cellValue.trim()}
                  title={cellValue || undefined}
                >{cellValue}</td>
              {/each}
            </tr>
          {:else}
            <tr>
              <td class="no-matches" colspan={table.columnCount + (showRowNumbers ? 1 : 0)}>
                Keine passenden Zeilen für „{filterText.trim()}“.
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {:else if !table?.warning}
      <div class="empty-csv">
        <strong>Leere Tabellendatei</strong>
        <span>Kommagetrennte oder tabulatorgetrennte Werte werden hier als Tabelle dargestellt.</span>
      </div>
    {/if}
  </div>
</div>

<style>
  .csv-preview {
    container-type: inline-size;
    display: grid;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    grid-template-rows: 36px minmax(0, 1fr);
    color: #d8dbe4;
    background: #111318;
  }

  .csv-toolbar {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 6px;
    padding: 0 8px;
    border-bottom: 1px solid #292d36;
    background: #171a20;
  }

  .csv-toolbar label {
    display: flex;
    align-items: center;
    gap: 6px;
    color: #7f8797;
    font-size: 9px;
    text-transform: uppercase;
  }

  select {
    height: 26px;
    padding: 0 22px 0 8px;
    border: 1px solid #343945;
    border-radius: 5px;
    color: #cbd0da;
    background: #111419;
    font-size: 10px;
    text-transform: none;
  }

  .csv-toolbar button {
    display: flex;
    height: 27px;
    align-items: center;
    gap: 5px;
    padding: 0 7px;
    border: 0;
    border-radius: 5px;
    color: #929aa9;
    background: transparent;
    cursor: pointer;
    font-size: 10px;
  }

  .csv-toolbar button:hover,
  .csv-toolbar button.active {
    color: #e1e4eb;
    background: #242833;
  }

  .csv-filter {
    display: flex;
    height: 26px;
    width: min(170px, 24vw);
    min-width: 96px;
    align-items: center;
    gap: 5px;
    padding: 0 5px 0 8px;
    border: 1px solid #343945;
    border-radius: 5px;
    color: #7f8797;
    background: #111419;
  }

  .csv-filter:focus-within {
    border-color: #6679dd;
  }

  .csv-filter input {
    min-width: 0;
    flex: 1;
    border: 0;
    outline: none;
    color: #cbd0da;
    background: transparent;
    font-size: 10px;
  }

  .csv-filter .filter-clear {
    width: 18px;
    height: 18px;
    padding: 0;
    justify-content: center;
  }

  .table-stats {
    overflow: hidden;
    margin-left: auto;
    color: #697283;
    font-size: 9px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .csv-scroll {
    min-width: 0;
    min-height: 0;
    overflow: auto;
  }

  .csv-notice {
    padding: 7px 12px;
    border-bottom: 1px solid #5d5435;
    color: #ddc277;
    background: #262219;
    font-size: 10px;
  }

  table {
    min-width: 100%;
    border-spacing: 0;
    border-collapse: separate;
    font-family: var(--font-mono);
    font-size: var(--csv-font-size);
  }

  th,
  td {
    max-width: 480px;
    padding: 5px 11px;
    overflow: hidden;
    border-right: 1px solid #262a33;
    border-bottom: 1px solid #262a33;
    text-align: left;
    text-overflow: ellipsis;
    vertical-align: top;
    white-space: pre;
  }

  .wrap-cells td:not(.row-number) {
    max-width: 480px;
    white-space: pre-wrap;
    overflow-wrap: break-word;
    text-overflow: clip;
  }

  th {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 0;
    color: #eef0f5;
    background: #1d2028;
    font-weight: 650;
    white-space: nowrap;
  }

  th.sorted {
    background: #242a3d;
  }

  .sort-header {
    display: flex;
    width: 100%;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 5px 11px;
    border: 0;
    color: inherit;
    background: transparent;
    cursor: pointer;
    font: inherit;
    text-align: left;
  }

  .sort-header.numeric {
    text-align: right;
  }

  .sort-header:hover {
    background: rgb(113 131 231 / 12%);
  }

  .header-copy {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sort-indicator {
    flex: 0 0 auto;
    color: #8796ed;
    font-size: 0.72em;
  }

  td.no-matches {
    padding: 20px 14px;
    color: #7f8797;
    font-family: var(--font-ui);
    font-size: 12px;
    text-align: center;
    white-space: normal;
  }

  th small {
    display: block;
    color: #6b7383;
    font-size: 0.72em;
    font-weight: 500;
  }

  .row-number {
    position: sticky;
    left: 0;
    z-index: 2;
    width: 1%;
    min-width: 42px;
    color: #6b7383;
    background: #171a20;
    text-align: right;
  }

  th.row-number {
    z-index: 3;
    background: #1d2028;
  }

  .numeric {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  td.numeric {
    color: #d6a7df;
  }

  td.empty {
    background: rgb(255 255 255 / 2%);
  }

  tbody tr:nth-child(2n) td {
    background: #14171d;
  }

  tbody tr:nth-child(2n) td.row-number {
    background: #171a20;
  }

  tbody tr:hover td {
    background: rgb(113 131 231 / 8%);
  }

  .empty-csv {
    display: flex;
    min-height: 100%;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 8px;
    padding: 24px;
    color: #737c8d;
    text-align: center;
  }

  .empty-csv strong {
    color: #aab0bd;
    font-size: 13px;
  }

  .empty-csv span {
    max-width: 620px;
    font-size: 12px;
  }

  .csv-preview.light {
    color: #2d323d;
    background: #fff;
  }

  .light .csv-toolbar {
    border-color: #dfe2e8;
    background: #f6f7f9;
  }

  .light select,
  .light .csv-filter {
    border-color: #d3d6de;
    color: #2e3440;
    background: #fff;
  }

  .light .csv-filter input {
    color: #2e3440;
  }

  .light .csv-toolbar button:hover,
  .light .csv-toolbar button.active {
    color: #252a35;
    background: #e8eaf0;
  }

  .light th,
  .light td {
    border-color: #e1e4ea;
  }

  .light th {
    color: #202530;
    background: #eef0f4;
  }

  .light th.sorted {
    background: #e2e7f9;
  }

  .light .sort-indicator {
    color: #435bce;
  }

  .light .row-number {
    color: #7c8595;
    background: #f5f6f8;
  }

  .light th.row-number {
    background: #eef0f4;
  }

  .light td.numeric {
    color: #8b4a9b;
  }

  .light tbody tr:nth-child(2n) td {
    background: #f9fafb;
  }

  .light tbody tr:nth-child(2n) td.row-number {
    background: #f5f6f8;
  }

  .light .csv-notice {
    border-color: #ded29e;
    color: #756321;
    background: #fffbea;
  }

  @container (max-width: 540px) {
    .csv-toolbar label > span,
    .csv-toolbar button span {
      display: none;
    }
  }
</style>
