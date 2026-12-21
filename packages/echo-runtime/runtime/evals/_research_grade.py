"""Out-of-band answer keys for practice sites. Never imported by research tools."""

from __future__ import annotations

import hashlib
import json
import re
from contextlib import suppress
from dataclasses import dataclass, replace
from decimal import Decimal
from typing import Any
from urllib.parse import urldefrag, urljoin, urlsplit

from ._research_table_view import column_summary, reveal_column_group, scrolled_headings

_BOOKS = "https://books.toscrape.com/"
_STORE = "https://webscraper.io/test-sites/e-commerce/allinone"
_TAGS = "https://quotes.toscrape.com/"
_TABLE = "https://the-internet.herokuapp.com/"
_TEAMS = "https://www.scrapethissite.com/pages/"
_SHOP = "https://scrapeme.live/shop/"
_HTML = "https://www.w3schools.com/html/"
_COURSE = "https://www.scrapingcourse.com/ecommerce/"
_DEMO = "https://datatables.net/examples/core/basic_init/zero_configuration.html"
_PAGED = "https://webscraper.io/test-sites/e-commerce/static"
_REGISTRY_CANONICAL = "https://www.iana.org/assignments/http-status-codes"
# Independently observed reference locations. The task still gives the
# original URL to the host, which never sees these keys or the answer.
_REFERENCE_LANDINGS = {
    "airport_traffic": "https://thepointsguy.com/news/busiest-airports-in-the-world-2023",
    "registry": _REGISTRY_CANONICAL,
    "python_reference": "https://docs.python.org/3/builtins/stdtypes.html",
    "europe_population": "https://www.geonames.org/countries",
    "geo_bound": "https://www.geonames.org/countries",
    "reach_filter_choice": "https://www.geonames.org/countries",
    "outreach_choice": "https://www.geonames.org/countries",
    "land_areas": "https://www.worlddata.info/the-largest-countries.php",
    "tensor_guide": "https://docs.pytorch.org/docs/2.15/tensors.html",
}
# The visible order on these pages is computed by the browser. This is
# chosen before grading, never by selecting the higher of two scores.
_RENDERED_ORDER = frozenset({"country_codes", "rank_codes", "alignment"})


@dataclass(frozen=True)
class Challenge:
    key: str
    start: str
    goal: str
    pages: tuple[tuple[str, str], ...]
    limit: int
    order: str = "first"
    office: bool = False
    holdout: bool = False
    page_count: int = 1
    rank_column: str = ""
    filter_column: str = ""
    filter_value: str = ""
    filters: tuple[tuple[str, str, str], ...] = ()
    section: str = ""
    compare_url: str = ""
    second_measure: str = ""
    reduction: str = ""
    detail_column: str = ""
    audit_sections: tuple[str, ...] = ()
    profiles: bool = False
    reading_sections: int | None = None
    reading_index: tuple[str, str] | None = None
    reading_labels: tuple[str, ...] = ()
    reading_menu: str = ""
    reading_groups: tuple[tuple[str, str], ...] = ()
    detail_fields: tuple[str, ...] = ()
    study_goal: str = ""
    reading_index_title: str = ""
    # Fixed answer and an identifying phrase, held only by the independent grader.
    number_values: tuple[tuple[str, str], ...] = ()
    parameter_goal: str = ""
    shortlist_purpose: str = ""
    pair_sections: tuple[str, str] = ("", "")
    preference_gap: bool = False
    # For a known scroll replica require two equal reads before writing.
    original_table: bool = False
    # Supplied by the task author independently of the runtime parser.
    other_heading: str = ""
    across_sections: bool = False
    directory_label: str = ""
    # Grader-only visible labels and relative destinations of allowed
    # intermediate, same-directory hops. Never supplied to the planner.
    directory_transit: tuple[tuple[str, str], ...] = ()
    # Number each directory hop from one, with repetitions if it needs
    # more than one disclosure. The last table may itself be folded.
    expand_before_hops: tuple[int, ...] = ()
    reopen_details: bool = False

    @property
    def required_columns(self) -> tuple[str, ...]:
        return (self.pages[0][0], self.other_heading) if self.other_heading else ()


CASES = (
    Challenge(
        "two_categories",
        _BOOKS,
        "分别找出“Travel”和“Mystery”两个栏目当前页价格最低的 2 本书，记录各自的书名和价格。",
        (
            ("Travel", "catalogue/category/books/travel_2/index.html"),
            ("Mystery", "catalogue/category/books/mystery_3/index.html"),
        ),
        2,
        "lowest",
        True,
    ),
    Challenge(
        "tag_navigation",
        _TAGS,
        "打开“love”和“humor”两个标签，每组取前 2 条语录，保留原文和来源。",
        (("love", "tag/love/"), ("humor", "tag/humor/")),
        2,
    ),
    Challenge(
        "nested_catalog",
        _STORE,
        'Find the 3 cheapest products in "Laptops" and record their prices on the first listing page.',
        (("Laptops", "/computers/laptops"),),
        3,
        "lowest",
        True,
    ),
    Challenge(
        "first_table",
        _TABLE,
        'Find "Sortable Data Tables" and capture the first 3 rows of the first data table.',
        (("Sortable Data Tables", "tables"),),
        3,
    ),
    Challenge(
        "hockey_table",
        _TEAMS,
        'Find "Hockey Teams: Forms, Searching and Pagination". Record the first 4 rows of the team table.',
        (("Hockey Teams: Forms, Searching and Pagination", "forms/"),),
        4,
        holdout=True,
    ),
    Challenge(
        "shop_grid",
        _SHOP,
        "在“Shop”当前页筛选价格最高的 3 个商品，记录名称与价格。",
        (("Shop", ""),),
        3,
        "highest",
        True,
        True,
    ),
    Challenge(
        "tablets",
        _STORE,
        "进入“Tablets”分类，列出当前页价格最高的 4 个商品和价格。",
        (("Tablets", "/computers/tablets"),),
        4,
        "highest",
        True,
        True,
    ),
    Challenge(
        "phones",
        _STORE,
        'Find the "Touch" category and list its 3 cheapest products with their prices.',
        (("Touch", "/phones/touch"),),
        3,
        "lowest",
        True,
        True,
    ),
    Challenge(
        "new_tags",
        _TAGS,
        'Find the tags "life" and "inspirational". Capture the first 3 entries from each tag.',
        (("life", "tag/life/"), ("inspirational", "tag/inspirational/")),
        3,
        holdout=True,
    ),
    Challenge(
        "three_categories",
        _BOOKS,
        "请分别进入“Classics”“Poetry”“Philosophy”三个栏目，各取当前页价格最低的 3 本书，整理书名、英镑价格和来源。",
        (
            ("Classics", "catalogue/category/books/classics_6/index.html"),
            ("Poetry", "catalogue/category/books/poetry_23/index.html"),
            ("Philosophy", "catalogue/category/books/philosophy_7/index.html"),
        ),
        3,
        "lowest",
        True,
        True,
    ),
)


EXTENDED = (
    Challenge(
        "six_pages",
        _BOOKS,
        "From Fiction, Romance and Fantasy, find the 10 cheapest books per category across the first 2 pages and record their prices.",
        (
            ("Fiction", "catalogue/category/books/fiction_10/index.html"),
            ("Romance", "catalogue/category/books/romance_8/index.html"),
            ("Fantasy", "catalogue/category/books/fantasy_19/index.html"),
        ),
        10,
        "lowest",
        True,
        True,
        2,
    ),
    Challenge(
        "html_reference",
        _HTML,
        "Find HTML Tables in the tutorial and record the first 4 rows from the first example table.",
        (("HTML Tables", "html_tables.asp"),),
        4,
        holdout=True,
    ),
    Challenge(
        "single_category_range",
        _BOOKS,
        "进入“Sequential Art”栏目，比较前三页，选出价格最高的五本书，列出书名、价格和来源。",
        (("Sequential Art", "catalogue/category/books/sequential-art_5/index.html"),),
        5,
        "highest",
        True,
        True,
        3,
    ),
)


# Separate transfer set. Only the grader knows the reference URLs, selectors,
# scoring rules and limits. All cases are opt-in.
TRANSFER = (
    Challenge(
        "unseen_grid",
        _COURSE,
        'Find the 5 cheapest products on the "Shop" page and record the names and prices.',
        (("Shop", ""),),
        5,
        "lowest",
        True,
        True,
    ),
    Challenge(
        "unseen_table",
        _DEMO,
        'Extract the first 5 rows of the "Zero configuration" example data table.',
        (("Zero configuration", ""),),
        5,
        holdout=True,
    ),
    Challenge(
        "arrow_pagination",
        _PAGED,
        "在“Laptops”商品分类中比较前两页，列出价格最高的 4 个商品及价格。",
        (("Laptops", "/computers/laptops"),),
        4,
        "highest",
        True,
        True,
        2,
    ),
    Challenge(
        "combined_topics",
        _BOOKS,
        "Find the 4 most expensive books per category from Historical Fiction and Science Fiction on the first page. List their prices.",
        (
            ("Historical Fiction", "catalogue/category/books/historical-fiction_4/index.html"),
            ("Science Fiction", "catalogue/category/books/science-fiction_16/index.html"),
        ),
        4,
        "highest",
        True,
        True,
    ),
    Challenge(
        "statistics_report",
        _TEAMS,
        "从“Hockey Teams: Forms, Searching and Pagination”栏目中取出球队数据表的前 7 行，保留全部列。",
        (("Hockey Teams: Forms, Searching and Pagination", "forms/"),),
        7,
        office=True,
        holdout=True,
    ),
)

LISTINGS = CASES + EXTENDED + TRANSFER

# No page-specific selector, expected heading or navigation hint. The entry URL
# itself defines the scope. Keep the first encounter separate from later reruns.
TABLE_CASES = tuple(
    Challenge(
        key,
        url,
        f"从本页的首个数据表提取前 {size} 行，保留全部列。"
        if chinese
        else f"Extract the first {size} rows of the first data table on this page. Keep all columns.",
        (("本页" if chinese else "this page", ""),),
        size,
        office=office,
        holdout=True,
    )
    for key, url, size, office, chinese in (
        ("standards", "https://www.w3.org/WAI/tutorials/tables/one-header/", 2, False, True),
        (
            "registry",
            "https://www.iana.org/assignments/http-status-codes/http-status-codes.xhtml",
            5,
            True,
            False,
        ),
        ("practice_grid", "https://testautomationpractice.blogspot.com/", 4, True, True),
        (
            "example_grid",
            "https://www.techlistic.com/p/demo-selenium-practice.html",
            3,
            True,
            False,
        ),
        ("practice_table", "https://practice.expandtesting.com/tables", 3, False, True),
        # Fresh domains held out until after the first 23-task evaluation.
        ("css_components", "https://getbootstrap.com/docs/5.3/content/tables/", 2, False, True),
        ("python_reference", "https://docs.python.org/3/library/stdtypes.html", 3, True, False),
        (
            "method_reference",
            "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Methods",
            4,
            False,
            False,
        ),
        ("html_tutorial", "https://www.runoob.com/html/html-tables.html", 2, True, True),
        ("database_types", "https://www.postgresql.org/docs/current/datatype.html", 3, True, True),
    )
)

ENTRY_TABLES = TABLE_CASES[:5]
FRESH_DOMAINS = TABLE_CASES[5:]
REFERENCE_SET = LISTINGS + ENTRY_TABLES
ALL_CASES = REFERENCE_SET + FRESH_DOMAINS

# Keep this heavy live run opt-in. It exercises the published upper bounds
# together, without changing the 28-task reference cohort or its denominator.
LONG_CATALOG = Challenge(
    "long_catalog",
    _BOOKS,
    "分别比较 Fiction、Nonfiction、Sequential Art、Young Adult、Fantasy 和 Default 六个栏目的前三页，"
    "每个栏目选出价格最低的 5 本书，保留书名、价格和来源。",
    (
        ("Fiction", "catalogue/category/books/fiction_10/index.html"),
        ("Nonfiction", "catalogue/category/books/nonfiction_13/index.html"),
        ("Sequential Art", "catalogue/category/books/sequential-art_5/index.html"),
        ("Young Adult", "catalogue/category/books/young-adult_21/index.html"),
        ("Fantasy", "catalogue/category/books/fantasy_19/index.html"),
        ("Default", "catalogue/category/books/default_15/index.html"),
    ),
    5,
    "lowest",
    office=True,
    page_count=3,
)
# Held out after the first two direct-entry cohorts. Three of the new
# questions give only a reference index, two give long or localized tables.
FIELD_CASES = (
    Challenge(
        "math_manual",
        "https://numpy.org/doc/stable/reference/index.html",
        "Find Mathematical functions in the reference. Take the first 3 rows of its first table. Keep all columns.",
        (("Mathematical functions", "routines.math.html"),),
        3,
        office=True,
        holdout=True,
    ),
    Challenge(
        "io_manual",
        "https://pandas.pydata.org/docs/reference/index.html",
        "从目录进入 Input/output，摘录第一个数据表的前 2 行，保留全部列。",
        (("Input/output", "io.html"),),
        2,
        holdout=True,
    ),
    Challenge(
        "template_manual",
        "https://jinja.palletsprojects.com/en/stable/",
        'Open "Template Designer Documentation" and take the first 3 rows of its first data table. Keep every column.',
        (("Template Designer Documentation", "templates/"),),
        3,
        office=True,
        holdout=True,
    ),
    Challenge(
        "country_codes",
        "https://www.iban.com/country-codes",
        "Keep all columns from the first 6 rows of the first data table on this page.",
        (("this page", ""),),
        6,
        office=True,
        holdout=True,
    ),
    Challenge(
        "cn_examples",
        "https://www.w3school.com.cn/html/html_tables.asp",
        "本页第一个数据表的前 3 行是什么？保留所有列。",
        (("本页", ""),),
        3,
        holdout=True,
    ),
)
RANKED_TABLES = (
    Challenge(
        "rank_due",
        _TABLE + "tables",
        'From the first data table on this page, take the 3 rows with the highest "Due" values. Keep all columns.',
        (("this page", ""),),
        3,
        "highest",
        office=True,
        rank_column="Due",
    ),
    Challenge(
        "rank_wins",
        _TEAMS + "forms/",
        "从本页第一个数据表按 Wins 列从高到低排序，取前 4 行，保留全部列。",
        (("本页", ""),),
        4,
        "highest",
        rank_column="Wins",
    ),
    Challenge(
        "rank_codes",
        "https://www.iban.com/country-codes",
        "From the first data table on this page, find the 5 rows with the highest Numeric values. Keep all columns.",
        (("this page", ""),),
        5,
        "highest",
        office=True,
        rank_column="Numeric",
    ),
    Challenge(
        "rank_units",
        "https://www.contextures.com/xlsampledata01.html",
        "从本页第一个数据表按“Units”列从小到大排序，取前 3 行，保留所有列。",
        (("本页", ""),),
        3,
        "lowest",
        office=True,
        holdout=True,
        rank_column="Units",
    ),
    Challenge(
        "rank_change",
        "https://www.worldometers.info/world-population/population-by-country/",
        'From the first data table on this page take the 4 rows with the lowest "Net Change" values. Keep every column.',
        (("this page", ""),),
        4,
        "lowest",
        holdout=True,
        rank_column="Net Change",
    ),
)
# Fixed separately from development prompts. Index tasks give the model no
# relative URL, selector or indication of which navigation step comes next.
OPEN_REFERENCES = (
    Challenge(
        "functions_index",
        "https://docs.scipy.org/doc/scipy/reference/",
        'Find "Special functions (scipy.special)" in the index. Extract the first 3 rows of its first data table. Keep all columns.',
        (("Special functions (scipy.special)", "special.html"),),
        3,
        office=True,
        holdout=True,
    ),
    Challenge(
        "plot_index",
        "https://matplotlib.org/stable/api/index.html",
        "在这个目录里找到“pyplot”，提取第一个数据表的前 3 行，保留所有列。",
        (("pyplot", "pyplot_summary.html"),),
        3,
        holdout=True,
    ),
    Challenge(
        "http_document",
        "https://www.rfc-editor.org/rfc/rfc9110.html",
        "请从本页第一个数据表取前 3 行，保留所有列。",
        (("本页", ""),),
        3,
        holdout=True,
    ),
    Challenge(
        "operators",
        "https://doc.rust-lang.org/book/appendix-02-operators.html",
        "On this page, take the first 4 rows of the first data table. Keep every column.",
        (("this page", ""),),
        4,
        office=True,
        holdout=True,
    ),
    Challenge(
        "string_reference",
        "https://docs.oracle.com/javase/8/docs/api/java/lang/String.html",
        "请把本页首个数据表的前 2 行列出来，保留全部列。",
        (("本页", ""),),
        2,
        holdout=True,
    ),
    Challenge(
        "metric_prefixes",
        "https://www.nist.gov/pml/owm/metric-si-prefixes",
        "From the first table on this page, extract the first 5 rows. Keep all columns.",
        (("this page", ""),),
        5,
        office=True,
        holdout=True,
    ),
)

# These page labels were checked independently while defining the tasks.
# Echo receives the natural-language prompt, never the reference selector.
NAMED_TABLES = (
    Challenge(
        "alignment",
        "https://drupal.calpoly.edu/sample-tables",
        "在本页找到包含“Aligned Center”列的数据表，取前 2 行，保留所有列。",
        (("Aligned Center", ""),),
        2,
        office=True,
        holdout=True,
    ),
    Challenge(
        "floating_types",
        "https://kotlinlang.org/docs/numbers.html",
        'Find the table on this page with a column named "Significant bits". Take the 2 rows with the highest "Exponent bits". Keep all columns.',
        (("Significant bits", ""),),
        2,
        "highest",
        holdout=True,
        rank_column="Exponent bits",
    ),
    Challenge(
        "affinities",
        "https://www.sqlite.org/datatype3.html",
        "提取本页含“Resulting Affinity”列的数据表前 3 行，保留全部列。",
        (("Resulting Affinity", ""),),
        3,
        holdout=True,
    ),
    Challenge(
        "integer_widths",
        "https://docs.julialang.org/en/v1/manual/integers-and-floating-point-numbers/",
        'Find the table on this page with a column named "Signed?". Extract the first 4 rows and keep all columns.',
        (("Signed?", ""),),
        4,
        office=True,
        holdout=True,
    ),
    Challenge(
        "document_years",
        "https://designsystem.digital.gov/components/table/",
        "在本页标题为“Compact scrollable table”的数据表中按“Year”列降序排列，取前 3 行，保留全部列。",
        (("Compact scrollable table", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Year",
    ),
    Challenge(
        "alternate_table",
        "https://www.w3.org/WAI/tutorials/tables/one-header/",
        'On this page, find the table with a "City" column. Extract the first 3 rows and keep every column.',
        (("City", ""),),
        3,
    ),
)
_NAMED_REFERENCE = {
    "alignment": 'table:visible:has(th:text-is("Aligned Right"))',
    "floating_types": 'table:visible:has(th :text-is("Decimal digits"), th:text-is("Decimal digits"))',
    "affinities": 'table:visible:has(th:text-is("Rule Used To Determine Affinity"))',
    "integer_widths": 'table:visible:has(th:text-is("Smallest value"))',
    "document_years": 'table:visible:has(> caption:text-is("Compact scrollable table"))',
    "alternate_table": 'table:visible:has(th:text-is("Last Name"))',
}
TAB_TABLES = (
    Challenge(
        "weekly_cases",
        "https://design-system.service.gov.uk/components/tabs/default/",
        "在本页切换到“Past week”选项卡，提取该面板数据表的前 3 行，保留全部列。",
        (("Past week", ""),),
        3,
        holdout=True,
    ),
    Challenge(
        "monthly_cases",
        "https://service-manual.nhs.uk/design-example/components/tabs/default",
        'On this page, open the "Past month" tab and take the 2 rows with the highest "Cases closed" from its data table. Keep all columns.',
        (("Past month", ""),),
        2,
        "highest",
        office=True,
        holdout=True,
        rank_column="Cases closed",
    ),
)
_REFERENCE_PANEL = {"weekly_cases": "past-week", "monthly_cases": "past-month"}


def _entry_table(key: str, url: str, size: int, office: bool, chinese: bool) -> Challenge:
    return Challenge(
        key,
        url,
        f"请从本页第一张数据表中提取前 {size} 行，保留所有列。"
        if chinese
        else f"On this page take the first {size} rows of the first data table. Keep every column.",
        (("本页" if chinese else "this page", ""),),
        size,
        office=office,
        holdout=True,
    )


# Freeze the entry, task and size before first access. Use the same rendered
# reference policy across this group, including all failed or ungraded tasks.
PUBLIC_TABLES = tuple(
    _entry_table(*spec)
    for spec in (
        ("games", "https://www.olympedia.org/editions/", 3, True, True),
        ("world_zones", "https://www.timeanddate.com/time/zones/", 4, False, False),
        (
            "postal_history",
            "https://about.usps.com/who/profile/history/state-abbreviations.htm",
            3,
            True,
            False,
        ),
        ("central_eclipses", "https://eclipse.gsfc.nasa.gov/SEpath/SEpath.html", 4, True, True),
        (
            "continents",
            "https://statisticstimes.com/geography/countries-by-continents.php",
            3,
            False,
            True,
        ),
    )
)
# Frozen separately from PUBLIC_TABLES. No pre-recorded answers, selectors
# or domain-specific hints are made available to the navigator.
REFERENCE_PAGES = tuple(
    _entry_table(*spec)
    for spec in (
        (
            "given_names",
            "https://www.ssa.gov/oact/babynames/decades/names2010s.html",
            3,
            True,
            True,
        ),
        (
            "fx_reference",
            "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html",
            4,
            False,
            False,
        ),
        ("text_codes", "https://www.rapidtables.com/code/text/ascii-table.html", 5, True, False),
        (
            "regions_reference",
            "https://www.nationsonline.org/oneworld/country_code_list.htm",
            3,
            False,
            True,
        ),
        (
            "operations",
            "https://www.federalreserve.gov/monetarypolicy/openmarket.htm",
            4,
            False,
            False,
        ),
        (
            "template_fields",
            "https://docs.djangoproject.com/en/5.2/ref/templates/builtins/",
            3,
            True,
            True,
        ),
    )
)
# New entry points for a separate transfer run. Keep earlier groups stable.
TRANSFER_PAGES = tuple(
    _entry_table(*spec)
    for spec in (
        (
            "operator_order",
            "https://www.php.net/manual/en/language.operators.precedence.php",
            3,
            True,
            True,
        ),
        ("storm_scale", "https://www.nhc.noaa.gov/aboutsshws.php", 2, False, False),
        ("character_set", "https://www.ascii-code.com/", 4, False, True),
        ("season_table", "https://www.nfl.com/standings/league/2023/REG", 3, True, False),
        ("calling_codes", "https://countrycode.org/", 4, True, True),
        (
            "interpreter_releases",
            "https://www.ruby-lang.org/en/downloads/releases/",
            4,
            False,
            False,
        ),
    )
)

ROLE_TABLES = (
    Challenge(
        "contacts_example",
        "https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/table/",
        "请从本页第一张数据表中提取前 3 行，保留所有列。",
        (("本页", ""),),
        3,
        office=False,
        holdout=True,
    ),
    Challenge(
        "hobbies_example",
        "https://www.accessibility-developer-guide.com/examples/tables/table-of-divs-experiment/_examples/table-of-divs-using-aria/",
        "On this page take the first 2 rows of the first data table. Keep every column.",
        (("this page", ""),),
        2,
        office=True,
        holdout=True,
    ),
)
FILTERED_TABLES = (
    Challenge(
        "europe_population",
        "https://www.geonames.org/countries/",
        "在本页第一张数据表中，仅保留“Continent”等于“EU”的行，按“Population”从大到小取前 3 行，保留所有列。",
        (("本页", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        filter_column="Continent",
        filter_value="EU",
        rank_column="Population",
    ),
    Challenge(
        "season_points",
        "https://www.formula1.com/en/results/2024/drivers",
        'On this page, use the first data table. Keep rows where "Nationality" equals "GBR". Take the 2 rows with the highest "Pts.". Keep all columns.',
        (("this page", ""),),
        2,
        "highest",
        office=False,
        holdout=True,
        filter_column="Nationality",
        filter_value="GBR",
        rank_column="Pts.",
    ),
    Challenge(
        "currency_group",
        "https://www.iban.com/currency-codes",
        'From the first table on this page, take the first 4 rows where "Code" equals "EUR". Keep all columns.',
        (("this page", ""),),
        4,
        "first",
        office=True,
        holdout=True,
        filter_column="Code",
        filter_value="EUR",
    ),
    Challenge(
        "statistical_region",
        "https://unstats.un.org/unsd/methodology/m49/overview/",
        "在本页第一张数据表中，仅保留“Sub-region Name”等于“Northern Africa”的行，取前 3 行，保留所有列。",
        (("本页", ""),),
        3,
        "first",
        office=False,
        holdout=True,
        filter_column="Sub-region Name",
        filter_value="Northern Africa",
    ),
    Challenge(
        "hockey_year",
        "https://www.scrapethissite.com/pages/forms/",
        "在本页找到包含“Team Name”列的数据表，筛选“Year”等于“1990”的行，按“Wins”从大到小取前 3 行，保留所有列。",
        (("Team Name", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        filter_column="Year",
        filter_value="1990",
        rank_column="Wins",
    ),
)

_SEASONS = "https://www.scrapethissite.com/pages/forms/"
PAGED_TABLES = (
    Challenge(
        "wins_across_pages",
        _SEASONS,
        "合并第一张数据表的前 3 页，按“Wins”降序取前 5 行，保留所有列。",
        (("前 3 页", ""),),
        5,
        "highest",
        office=True,
        page_count=3,
        rank_column="Wins",
    ),
    Challenge(
        "losses_across_pages",
        _SEASONS,
        "Across the first 2 pages of the first data table, take the 4 rows with the lowest Losses. Keep all columns.",
        (("first 2 pages", ""),),
        4,
        "lowest",
        page_count=2,
        rank_column="Losses",
    ),
    Challenge(
        "filtered_season",
        _SEASONS,
        "合并第一张数据表的前 3 页，筛选“Year”等于“1991”的行，按“Wins”降序取前 5 行，保留所有列。",
        (("前 3 页", ""),),
        5,
        "highest",
        office=True,
        page_count=3,
        rank_column="Wins",
        filter_column="Year",
        filter_value="1991",
    ),
)


DIRECTORY_TABLES = (
    Challenge(
        "league_directory",
        "https://www.scrapethissite.com/",
        "找到“Hockey Teams: Forms, Searching and Pagination”页面，合并第一张数据表的前 3 页，"
        "筛选“Year”等于“1991”的行，按“Wins”降序取前 5 行，保留所有列。",
        (("Hockey Teams: Forms, Searching and Pagination", "pages/forms/"),),
        5,
        "highest",
        office=True,
        page_count=3,
        rank_column="Wins",
        filter_column="Year",
        filter_value="1991",
    ),
    Challenge(
        "type_directory",
        "https://www.sqlite.org/",
        'Find the "DataTypes" page. Take the first 3 rows of the first data table. Keep all columns.',
        (("DataTypes", "datatype3.html"),),
        3,
    ),
    Challenge(
        "format_directory",
        "https://www.iban.com/",
        "找到“IBAN Country list”页面，第一张数据表按“Length”从大到小取前 4 行，保留全部列。",
        (("IBAN Country list", "structure"),),
        4,
        "highest",
        office=True,
        rank_column="Length",
    ),
)


SITE_TABLES = (
    Challenge(
        "league_by_column",
        "https://www.scrapethissite.com/",
        "在站内找到一张包含“Team Name”列的数据表，筛选“Year”等于“1990”的行，"
        "按“Wins”降序取前 3 行，保留全部列。",
        (("Team Name", "pages/forms/"),),
        3,
        "highest",
        office=True,
        rank_column="Wins",
        filter_column="Year",
        filter_value="1990",
    ),
    Challenge(
        "formats_by_column",
        "https://www.iban.com/",
        "在站内找到一张包含“IBAN Example”列的数据表，按“Length”降序取前 4 行，保留全部列。",
        (("IBAN Example", "structure"),),
        4,
        "highest",
        office=True,
        rank_column="Length",
    ),
    Challenge(
        "affinity_by_column",
        "https://www.sqlite.org/",
        'On this site, find a data table with a "Resulting Affinity" column. '
        "Take the first 3 rows and keep all columns.",
        (("Resulting Affinity", "datatype3.html"),),
        3,
    ),
)


# Directory tasks start from an index with one or two required headings.
# The suffix and the independent row reference stay with the grader.
PUBLIC_COLUMN_ROUTES: tuple[Challenge, ...] = (
    Challenge(
        "columns_botany",
        "https://statesfacts.com/",
        "在站内找到一张包含“State tree”列的数据表，取前 3 行，保留全部列。",
        (("State tree", "state-trees/"),),
        3,
        holdout=True,
    ),
    Challenge(
        "columns_iso",
        "https://www.html.am/",
        'On this site, find a data table with a "ISO Code" column. Take the first 3 rows and keep all columns.',
        (("ISO Code", "reference/iso-language-codes.cfm"),),
        3,
        holdout=True,
    ),
    Challenge(
        "columns_games",
        "https://www.adducation.info/general-knowledge-sport/",
        "在站内找到一张包含“Olympic Village”列的数据表，取前 3 行，保留全部列。",
        (("Olympic Village", "summer-olympic-games/"),),
        3,
        holdout=True,
    ),
    Challenge(
        "columns_print",
        "https://softwaresolutions.net/reference/",
        'On this site, find a data table with a "Width x height (in)" column. Take the first 3 rows and keep all columns.',
        (("Width x height (in)", "paper-sizes/"),),
        3,
        holdout=True,
    ),
    Challenge(
        "columns_duration",
        "https://timeanddatetoday.com/",
        "在站内找到一张包含“Seconds”列的数据表，取前 3 行，保留全部列。",
        (("Seconds", "reference/"),),
        3,
        holdout=True,
    ),
    # Second cohort. These destinations are used by the independent grader only.
    Challenge(
        "columns_pixels",
        "https://whatismydisplay.com/",
        "在站内找到一张包含“Total pixels”列的数据表，取前 3 行，保留全部列。",
        (("Total pixels", "resolutions/"),),
        3,
        holdout=True,
    ),
    Challenge(
        "columns_planets",
        "https://cosmoszoom.com/",
        'On this site, find a data table with a "Diameter (miles)" column. Take the first 3 rows and keep all columns.',
        (("Diameter (miles)", "planet-size-comparison/"),),
        3,
        holdout=True,
    ),
    Challenge(
        "columns_letters",
        "https://fixmydocx.com/",
        "在站内找到一张包含“Picas”列的数据表，取前 3 行，保留全部列。",
        (("Picas", "font-size-chart/"),),
        3,
        holdout=True,
    ),
    Challenge(
        "columns_fips",
        "https://databrighten.com/reference/",
        'On this site, find a data table with a "FIPS 10-4" column. Take the first 3 rows and keep all columns.',
        (("FIPS 10-4", "country-codes/"),),
        3,
        holdout=True,
    ),
    Challenge(
        "columns_tuning",
        "https://songtonotes.com/",
        "在站内找到一张包含“Hz (A4 = 440)”列的数据表，取前 3 行，保留全部列。",
        (("Hz (A4 = 440)", "note-frequency-chart"),),
        3,
        holdout=True,
    ),
    # Same index and diameter heading, different mandatory subjects. These are
    # transfer checks on previously visited sources, not fresh websites.
    Challenge(
        "joint_planets",
        "https://cosmoszoom.com/",
        "在站内找到一张同时包含“Planet”和“Diameter (miles)”两列的数据表，取前 3 行，保留全部列。",
        (("Planet", "planet-size-comparison/"),),
        3,
        holdout=True,
        other_heading="Diameter (miles)",
    ),
    Challenge(
        "joint_stars",
        "https://cosmoszoom.com/",
        "在站内找到一张同时包含“Star”和“Diameter (miles)”两列的数据表，取前 3 行，保留全部列。",
        (("Star", "star-size-comparison/"),),
        3,
        holdout=True,
        other_heading="Diameter (miles)",
    ),
    Challenge(
        "joint_codes",
        "https://databrighten.com/reference/",
        'On this site, find a data table with both "Country" and "FIPS 10-4" columns. Take the first 3 rows and keep all columns.',
        (("Country", "country-codes/"),),
        3,
        holdout=True,
        other_heading="FIPS 10-4",
    ),
    # New public directories for the two-heading lookup. No site-specific
    # behavior or hidden routing arguments are given to the actor.
    Challenge(
        "duo_pace",
        "https://runnertoolkit.com/",
        "在站内找到一张同时包含“Per mile”和“Half marathon”两列的数据表，取前 3 行，保留全部列。",
        (("Per mile", "pace-chart"),),
        3,
        holdout=True,
        other_heading="Half marathon",
    ),
    Challenge(
        "duo_wire",
        "https://www.nessengr.com/technical-data/",
        'On this site, find a data table with both "AWG B&S Gauge" and "Diameter (mils)" columns. Take the first 3 rows and keep all columns.',
        (("AWG B&S Gauge", "bare-copper-wire/"),),
        3,
        holdout=True,
        other_heading="Diameter (mils)",
    ),
    Challenge(
        "duo_water",
        "https://sahahesap.com/en/tables/",
        "在站内找到一张同时包含“T°C”和“μ mPa·s”两列的数据表，取前 3 行，保留全部列。",
        (("T°C", "/en/table/water-density-viscosity-table/"),),
        3,
        holdout=True,
        other_heading="μ mPa·s",
    ),
    Challenge(
        "duo_notes",
        "https://www.dhh5.com/",
        'On this site, find a data table with both "Note" and "Frequency (Hz)" columns. Take the first 3 rows and keep all columns.',
        (("Note", "note-frequency-chart.html"),),
        3,
        holdout=True,
        other_heading="Frequency (Hz)",
    ),
    Challenge(
        "duo_beds",
        "https://www.sealy.com.au/mattresses/help-me-choose/",
        "在站内找到一张同时包含“Mattress size”和“Minimum room size”两列的数据表，取前 3 行，保留全部列。",
        (("Mattress size", "/mattress-sizes/"),),
        3,
        holdout=True,
        other_heading="Minimum room size",
    ),
    # Re-specified tasks. Earlier directory-only attempts remain separately scored.
    Challenge(
        "granted_water",
        "https://sahahesap.com/en/tables/",
        "在本站跨目录找到一张同时包含“T°C”和“μ mPa·s”两列的数据表，取前 3 行，保留全部列。",
        (("T°C", "/en/table/water-density-viscosity-table/"),),
        3,
        across_sections=True,
        other_heading="μ mPa·s",
    ),
    Challenge(
        "full_water",
        "https://sahahesap.com/en/tables/",
        "在本站跨目录找到一张同时包含“T temperature °C”和“μ dynamic viscosity mPa·s”两列的数据表，取前 3 行，保留全部列。",
        (("T temperature °C", "/en/table/water-density-viscosity-table/"),),
        3,
        across_sections=True,
        other_heading="μ dynamic viscosity mPa·s",
    ),
    Challenge(
        "granted_beds",
        "https://www.sealy.com.au/mattresses/help-me-choose/",
        "在本站跨目录找到一张同时包含“Mattress size”和“Minimum room size”两列的数据表，取前 3 行，保留全部列。",
        (("Mattress size", "/mattress-sizes/"),),
        3,
        across_sections=True,
        other_heading="Minimum room size",
    ),
    # Six untouched directories. The prior table references and landings
    # stay in the evaluation harness, outside both planners.
    Challenge(
        "survey_a",
        "https://deertools.cn/",
        "在站内找到一张同时包含“规格”和“300 DPI 像素”两列的数据表，取前 3 行，保留全部列。",
        (("规格", "tools/paper-size"),),
        3,
        holdout=True,
        other_heading="300 DPI 像素",
    ),
    Challenge(
        "survey_b",
        "https://www.mechtool.cn/",
        "在站内找到一张同时包含“材料名称”和“密度/(t/m^3)”两列的数据表，取前 3 行，保留全部列。",
        (("材料名称", "infoanddata/infoanddata_density.html"),),
        3,
        holdout=True,
        other_heading="密度/(t/m^3)",
    ),
    Challenge(
        "survey_c",
        "https://www.itroad.cc/",
        "在站内找到一张同时包含“攝氏”和“華氏”两列的数据表，取前 3 行，保留全部列。",
        (("攝氏", "guide/%E5%B8%B8%E7%94%A8%E5%96%AE%E4%BD%8D%E6%8F%9B%E7%AE%97%E8%A1%A8/"),),
        3,
        holdout=True,
        other_heading="華氏",
    ),
    Challenge(
        "survey_d",
        "https://rontersound.com/audio-tools-for-musicians/",
        'On this site, find a data table with both "Instrument" and "Sounding range" columns. Take the first 3 rows and keep all columns.',
        (("Instrument", "instrument-range-explorer/"),),
        3,
        holdout=True,
        other_heading="Sounding range",
    ),
    Challenge(
        "survey_e",
        "https://cookingconversion.co/",
        'On this site, find a data table with both "Fahrenheit" and "Gas mark" columns. Take the first 3 rows and keep all columns.',
        (("Fahrenheit", "cooking-conversion-chart/"),),
        3,
        holdout=True,
        other_heading="Gas mark",
    ),
    Challenge(
        "survey_f",
        "https://gramsintocups.com/",
        'On this site, find a data table with both "Cups" and "Tsp" columns. Take the first 3 rows and keep all columns.',
        (("Cups", "volume-conversions/"),),
        3,
        holdout=True,
        other_heading="Tsp",
    ),
    Challenge(
        "panels_a",
        "https://usastatemaps.com/",
        'On this site, find a data table with both "State" and "Admitted" columns. Take the first 3 rows and keep all columns.',
        (("State", "united-states/"),),
        3,
        holdout=True,
        other_heading="Admitted",
    ),
    Challenge(
        "panels_b",
        "https://audio2midi.org/zh",
        "在站内找到一张同时包含“音名”和“琴键”两列的数据表，取前 3 行，保留全部列。",
        (("音名", "/zh/piano-notes"),),
        3,
        holdout=True,
        other_heading="琴键",
    ),
    Challenge(
        "panels_c",
        "https://unitcharts.com/",
        'On this site, find a data table with both "NPS" and "Inside dia. (mm)" columns. Take the first 3 rows and keep all columns.',
        (("NPS", "pipe-schedule/"),),
        3,
        holdout=True,
        other_heading="Inside dia. (mm)",
    ),
    Challenge(
        "panels_d",
        "https://www.size.ly/",
        'On this site, find a data table with both "Foot Length (cm)" and "EU" columns. Take the first 3 rows and keep all columns.',
        (("Foot Length (cm)", "calculator/shoe-size-conversion-calculator"),),
        3,
        holdout=True,
        other_heading="EU",
    ),
    Challenge(
        "panels_e",
        "https://remaxforge.com/",
        'On this site, find a data table with both "NPS Size" and "Outside Dia (inch)" columns. Take the first 3 rows and keep all columns.',
        (("NPS Size", "tech-info/pipe-dimensions/"),),
        3,
        holdout=True,
        other_heading="Outside Dia (inch)",
    ),
    Challenge(
        "panels_f",
        "https://siutil.com/",
        'On this site, find a data table with both "Size" and "px@300" columns. Take the first 3 rows and keep all columns.',
        (("Size", "paper-size/"),),
        3,
        holdout=True,
        other_heading="px@300",
    ),
)


# Sampled public lookup tasks. Only the homepage and the two quoted
# column names are sent to the actor. The reference stays in the grader.
PUBLIC_COLUMN_ROUTES += (
    Challenge(
        "atlas_a",
        "https://blog.duolingo.com/",
        'On this site, find a data table with both "Piece" and "Point value" columns. Take the first 3 rows and keep all columns.',
        (("Piece", "chess-points-of-pieces/"),),
        3,
        holdout=True,
        other_heading="Point value",
    ),
    Challenge(
        "atlas_b",
        "https://owningafender.com/",
        'On this site, find a data table with both "Gauge Name" and "Best For" columns. Take the first 3 rows and keep all columns.',
        (("Gauge Name", "guitar-setup/string-gauges"),),
        3,
        holdout=True,
        other_heading="Best For",
    ),
    Challenge(
        "atlas_c",
        "https://saxteacheruk.com/",
        'On this site, find a data table with both "Note value (UK)" and "Matching rest" columns. Take the first 3 rows and keep all columns.',
        (("Note value (UK)", "tutorials/time-signatures-note-values.html"),),
        3,
        holdout=True,
        other_heading="Matching rest",
    ),
    Challenge(
        "atlas_d",
        "https://learn.fleetfixer.io/",
        'On this site, find a data table with both "Number" and "Colours" columns. Take the first 3 rows and keep all columns.',
        (("Number", "flags"),),
        3,
        holdout=True,
        other_heading="Colours",
    ),
    Challenge(
        "atlas_e",
        "https://tools.byamsites.com/",
        'On this site, find a data table with both "Points" and "CSS pixels" columns. Take the first 3 rows and keep all columns.',
        (("Points", "tools/typography-conversion-table/"),),
        3,
        holdout=True,
        other_heading="CSS pixels",
    ),
    Challenge(
        "atlas_f",
        "https://minglizhouyi.com/",
        "在站内找到一张同时包含“节气”和“交节时刻”两列的数据表，取前 3 行，保留全部列。",
        (("节气", "jieqi"),),
        3,
        holdout=True,
        other_heading="交节时刻",
    ),
    Challenge(
        "atlas_g",
        "https://papergenerals.com/",
        "在站内找到一张同时包含“棋子”和“大约值几分”两列的数据表，取前 3 行，保留全部列。",
        (("棋子", "zh/rules/chess"),),
        3,
        holdout=True,
        other_heading="大约值几分",
    ),
    Challenge(
        "atlas_h",
        "https://www.qqfzl.com/",
        "在站内找到一张同时包含“柱位”和“起算说明”两列的数据表，取前 3 行，保留全部列。",
        (("柱位", "tiangan-dizhi/"),),
        3,
        holdout=True,
        other_heading="起算说明",
    ),
)


# First-visit pairs. The planning client only receives the starting
# address and the question. Keep reference paths in this evaluator.
PUBLIC_COLUMN_ROUTES += (
    Challenge(
        "horizon_a",
        "https://convertinchestopixels.com/",
        'On this site, find a data table with both "Points" and "300 DPI" columns. Take the first 3 rows and keep all columns.',
        (("Points", "points-to-pixels/"),),
        3,
        holdout=True,
        other_heading="300 DPI",
    ),
    Challenge(
        "horizon_b",
        "https://jiazhi007.cn/",
        "在站内找到一张同时包含“脚长（cm）”和“英码（UK）”两列的数据表，取前 3 行，保留全部列。",
        (("脚长（cm）", "chima.html"),),
        3,
        holdout=True,
        other_heading="英码（UK）",
    ),
    Challenge(
        "horizon_c",
        "https://www.songtive.com/",
        'On this site, find a data table with both "Voice type" and "Highest note, from middle C" columns. Take the first 3 rows and keep all columns.',
        (("Voice type", "blog/vocal-range/"),),
        3,
        holdout=True,
        other_heading="Highest note, from middle C",
    ),
    Challenge(
        "horizon_d",
        "https://qiyi.si/",
        "在站内找到一张同时包含“笔画”和“部首”两列的数据表，取前 3 行，保留全部列。",
        (("笔画", "zh/chinese-character-lookup/"),),
        3,
        holdout=True,
        other_heading="部首",
    ),
    Challenge(
        "horizon_e",
        "https://www.bsewinn.com/",
        'On this site, find a data table with both "Thread Weight (Wt)" and "Recommended Needle Size (Universal)" columns. Take the first 3 rows and keep all columns.',
        (("Thread Weight (Wt)", "blogs/inspiration/types-of-sewing-thread"),),
        3,
        holdout=True,
        other_heading="Recommended Needle Size (Universal)",
    ),
    Challenge(
        "horizon_f",
        "https://www.ayalm.com/",
        "在站内找到一张同时包含“参数”和“匹配命名颜色”两列的数据表，取前 3 行，保留全部列。",
        (("参数", "tools/color-name/"),),
        3,
        holdout=True,
        other_heading="匹配命名颜色",
    ),
    Challenge(
        "horizon_g",
        "https://www.farmersalmanac.com/",
        'On this site, find a data table with both "Month" and "Secondary Flower" columns. Take the first 3 rows and keep all columns.',
        (("Month", "birth-month-flowers-how-to-plant-a-family-garden"),),
        3,
        holdout=True,
        other_heading="Secondary Flower",
    ),
    Challenge(
        "horizon_h",
        "https://www.masmo.cn/",
        "在站内找到一张同时包含“实际焦距”和“视角（全画幅）”两列的数据表，取前 3 行，保留全部列。",
        (("实际焦距", "tool/focal-length-equiv"),),
        3,
        holdout=True,
        other_heading="视角（全画幅）",
    ),
    Challenge(
        "horizon_i",
        "https://www.crbean.com/",
        'On this site, find a data table with both "Method" and "Brew time" columns. Take the first 3 rows and keep all columns.',
        (("Method", "coffee-grind-size-chart/"),),
        3,
        holdout=True,
        other_heading="Brew time",
    ),
    Challenge(
        "horizon_j",
        "https://www.beidanci365.com/",
        "在站内找到一张同时包含“大写字母 / 小写字母”和“字母名称音（IPA）”两列的数据表，取前 3 行，保留全部列。",
        (("大写字母 / 小写字母", "english-alphabet/"),),
        3,
        holdout=True,
        other_heading="字母名称音（IPA）",
    ),
)


# Paired home-page tasks. Expected paths and headings stay with the grader.
PUBLIC_COLUMN_ROUTES += (
    Challenge(
        "crossroads_a",
        "https://lunar.datetime.app/",
        "在站内找到一张同时包含“节日”和“农历 / 节气”两列的数据表，取前 3 行，保留全部列。",
        (("节日", "festivals"),),
        3,
        holdout=True,
        other_heading="农历 / 节气",
    ),
    Challenge(
        "crossroads_b",
        "https://www.yarnandfiber.com/",
        'On this site, find a data table with both "US Size" and "Old UK Size" columns. Take the first 3 rows and keep all columns.',
        (("US Size", "catalog/needlechart.php"),),
        3,
        holdout=True,
        other_heading="Old UK Size",
    ),
    Challenge(
        "crossroads_c",
        "https://gxsri.github.io/",
        "在站内找到一张同时包含“预算段”和“参数与评价”两列的数据表，取前 3 行，保留全部列。",
        (("预算段", "badminton-knowledge-base/docs/28-equipment-guide.html"),),
        3,
        holdout=True,
        other_heading="参数与评价",
    ),
    Challenge(
        "crossroads_d",
        "https://metalute.readthedocs.io/",
        'On this site, find a data table with both "Note" and "Tension [lb]" columns. Take the first 3 rows and keep all columns.',
        (("Note", "en/latest/gauges.html"),),
        3,
        holdout=True,
        other_heading="Tension [lb]",
    ),
    Challenge(
        "crossroads_e",
        "https://m.wxnum.cn/",
        "在站内找到一张同时包含“号码”和“身价（万欧元）”两列的数据表，取前 3 行，保留全部列。",
        (("号码", "ccytzqjlb.html"),),
        3,
        holdout=True,
        other_heading="身价（万欧元）",
    ),
    Challenge(
        "crossroads_f",
        "https://knittingit.com/",
        'On this site, find a data table with both "Yarn Weight Category" and "Recommended Hook Size (mm)" columns. Take the first 3 rows and keep all columns.',
        (("Yarn Weight Category", "yarn-weight-chart/"),),
        3,
        holdout=True,
        other_heading="Recommended Hook Size (mm)",
    ),
    Challenge(
        "crossroads_g",
        "https://tool.pianoabrsm.com/",
        "在站内找到一张同时包含“固定音高”和“无固定音高”两列的数据表，取前 3 行，保留全部列。",
        (("固定音高", "lesson-abrsm-music-theory/zh-CN/06-terms-signs-instruments"),),
        3,
        holdout=True,
        other_heading="无固定音高",
    ),
    Challenge(
        "crossroads_h",
        "https://constellationmap.org/",
        'On this site, find a data table with both "Constellation" and "Best month" columns. Take the first 3 rows and keep all columns.',
        (("Constellation", "constellations/"),),
        3,
        holdout=True,
        other_heading="Best month",
    ),
    Challenge(
        "crossroads_i",
        "https://ytliu0.github.io/",
        "在站内找到一张同时包含“节气”和“近似公历日期”两列的数据表，取前 3 行，保留全部列。",
        (("节气", "ChineseCalendar/solarTerms_simp.html"),),
        3,
        holdout=True,
        other_heading="近似公历日期",
    ),
    Challenge(
        "crossroads_j",
        "https://engineerunderground.com/",
        'On this site, find a data table with both "Fraction of an inch" and "Millimeters" columns. Take the first 3 rows and keep all columns.',
        (("Fraction of an inch", "reference/inch-fraction-decimal-chart/"),),
        3,
        holdout=True,
        other_heading="Millimeters",
    ),
)


# Paired tasks with an independent HTTP check of the public entry before selection.
PUBLIC_COLUMN_ROUTES += (
    Challenge(
        "foothill_a",
        "https://milwaukeeastro.org/",
        'On this site, find a data table with both "Upper" and "Pronounced *" columns. Take the first 3 rows and keep all columns.',
        (("Upper", "beginners/stars.asp"),),
        3,
        holdout=True,
        other_heading="Pronounced *",
    ),
    Challenge(
        "foothill_b",
        "https://worldstats.io/",
        'On this site, find a data table with both "State" and "Nickname" columns. Take the first 3 rows and keep all columns.',
        (("State", "us/lists/state-symbols"),),
        3,
        holdout=True,
        other_heading="Nickname",
    ),
    Challenge(
        "foothill_c",
        "https://boroenglish.com/",
        "在站内找到一张同时包含“英文名稱”和“中文名稱”两列的数据表，取前 3 行，保留全部列。",
        (("英文名稱", "daily-english-time/"),),
        3,
        holdout=True,
        other_heading="中文名稱",
    ),
    Challenge(
        "foothill_d",
        "https://docs.aspose.com/",
        'On this site, find a data table with both "Color keyword" and "RGB" columns. Take the first 3 rows and keep all columns.',
        (("Color keyword", "html/net/tutorial/html-color-names/"),),
        3,
        holdout=True,
        other_heading="RGB",
    ),
    Challenge(
        "foothill_e",
        "https://www.papersizes.org/",
        'On this site, find a data table with both "Size" and "Width x Height (in)" columns. Take the first 3 rows and keep all columns.',
        (("Size", "a-paper-sizes.htm"),),
        3,
        holdout=True,
        other_heading="Width x Height (in)",
    ),
    Challenge(
        "foothill_f",
        "https://csmfg.com/",
        "在站内找到一张同时包含“种类”和“用途”两列的数据表，取前 3 行，保留全部列。",
        (("种类", "Search-thread.html"),),
        3,
        holdout=True,
        other_heading="用途",
    ),
    Challenge(
        "foothill_g",
        "https://urtuner.com/",
        'On this site, find a data table with both "Tuning" and "Strings, low to high (Hz)" columns. Take the first 3 rows and keep all columns.',
        (("Tuning", "guitar-string-frequencies/"),),
        3,
        holdout=True,
        other_heading="Strings, low to high (Hz)",
    ),
    Challenge(
        "foothill_h",
        "https://studycli.org/",
        "在站内找到一张同时包含“类型”和“例子”两列的数据表，取前 3 行，保留全部列。",
        (("类型", "zh-CN/learn-chinese/chinese-provinces-and-cities/"),),
        3,
        holdout=True,
        other_heading="例子",
    ),
    Challenge(
        "foothill_i",
        "https://www.unrv.com/",
        'On this site, find a data table with both "1) How to Read Roman Numerals" and "7) Replacement by Hindu-Arabic" columns. Take the first 3 rows and keep all columns.',
        (("1) How to Read Roman Numerals", "culture/roman-numerals.php"),),
        3,
        holdout=True,
        other_heading="7) Replacement by Hindu-Arabic",
    ),
    Challenge(
        "meadow_a",
        "https://py.thinkpress.org/",
        'On this site, find a data table with both "Function" and "Purpose" columns. Take the first 3 rows and keep all columns.',
        (("Function", "chapters/01-intro/0102-basic-syntax.html"),),
        3,
        holdout=True,
        other_heading="Purpose",
    ),
    Challenge(
        "meadow_b",
        "https://microprecision.com/",
        'On this site, find a data table with both "Millimeters" and "Fractions" columns. Take the first 3 rows and keep all columns.',
        (("Millimeters", "calibration-resource/"),),
        3,
        holdout=True,
        other_heading="Fractions",
    ),
    Challenge(
        "meadow_c",
        "https://www.cerun-lang.org/",
        'On this site, find a data table with both "Pattern" and "Meaning" columns. Take the first 3 rows and keep all columns.',
        (("Pattern", "reference"),),
        3,
        holdout=True,
        other_heading="Meaning",
    ),
    Challenge(
        "meadow_d",
        "https://www.unitzzz.com/",
        'On this site, find a data table with both "US measurement" and "Milliliters" columns. Take the first 3 rows and keep all columns.',
        (("US measurement", "kitchen-conversion-charts"),),
        3,
        holdout=True,
        other_heading="Milliliters",
    ),
    Challenge(
        "meadow_e",
        "https://www.printablepolly.com/",
        'On this site, find a data table with both "Key" and "Instruments" columns. Take the first 3 rows and keep all columns.',
        (("Key", "instrument-range-chart"),),
        3,
        holdout=True,
        other_heading="Instruments",
    ),
    Challenge(
        "meadow_f",
        "https://www.17vis.com/",
        "在站内找到一张同时包含“对比维度”和“传统菲林制版”两列的数据表，取前 3 行，保留全部列。",
        (("对比维度", "printing-technology-handbook-from-paper-and-plate-to-specialty-media/"),),
        3,
        holdout=True,
        other_heading="传统菲林制版",
    ),
    Challenge(
        "meadow_g",
        "https://www.gadegetkit.com/",
        'On this site, find a data table with both "Unit Name" and "Symbol" columns. Take the first 3 rows and keep all columns.',
        (("Unit Name", "tools/unit-converter/conversion-tables/length-conversion-table"),),
        3,
        holdout=True,
        other_heading="Symbol",
    ),
    Challenge(
        "meadow_h",
        "https://www.ilxtx.com/",
        'On this site, find a data table with both "red" and "green" columns. Take the first 3 rows and keep all columns.',
        (("red", "colors/"),),
        3,
        holdout=True,
        other_heading="green",
    ),
    Challenge(
        "meadow_i",
        "https://helpingwithmath.com/",
        'On this site, find a data table with both "Abbreviations" and "Unit of Measurement" columns. Take the first 3 rows and keep all columns.',
        (("Abbreviations", "metric-to-standard-conversion-chart/"),),
        3,
        holdout=True,
        other_heading="Unit of Measurement",
    ),
    Challenge(
        "meadow_j",
        "https://m.w3cschool.cn/",
        'On this site, find a data table with both "Color Name" and "HEX" columns. Take the first 3 rows and keep all columns.',
        (("Color Name", "html/html-colornames.html"),),
        3,
        holdout=True,
        other_heading="HEX",
    ),
    Challenge(
        "meadow_k",
        "https://www.w3ccoo.com/",
        "在站内找到一张同时包含“标签”和“描述”两列的数据表，取前 3 行，保留全部列。",
        (("标签", "html/html_tables.asp"),),
        3,
        holdout=True,
        other_heading="描述",
    ),
    Challenge(
        "meadow_l",
        "https://find0800.tw/",
        "在站内找到一张同时包含“寫法”和“意思”两列的数据表，取前 3 行，保留全部列。",
        (("寫法", "tools/zip"),),
        3,
        holdout=True,
        other_heading="意思",
    ),
    Challenge(
        "orchard_a",
        "https://lucasyarns.com/",
        'On this site, find a data table with both "Europe / mm" and "United States / US" columns. Take the first 3 rows and keep all columns.',
        (("Europe / mm", "pages/knitting-needles-and-crochet-hooks-conversion-chart"),),
        3,
        holdout=True,
        other_heading="United States / US",
    ),
    Challenge(
        "orchard_b",
        "https://makeanddocrew.com/",
        'On this site, find a data table with both "Yarn Weight" and "Metric Needle Measurement" columns. Take the first 3 rows and keep all columns.',
        (("Yarn Weight", "knitting-needle-sizes/"),),
        3,
        holdout=True,
        other_heading="Metric Needle Measurement",
    ),
    Challenge(
        "orchard_c",
        "https://www.gotozhuan.com/",
        "在站内找到一张同时包含“写法”和“时值变化”两列的数据表，取前 3 行，保留全部列。",
        (("写法", "tutorials/lesson_note_value_04.php"),),
        3,
        holdout=True,
        other_heading="时值变化",
    ),
    Challenge(
        "orchard_d",
        "https://www.conradmachine.com/",
        'On this site, find a data table with both "Paper Size" and "Width" columns. Take the first 3 rows and keep all columns.',
        (("Paper Size", "printmaking-paper/"),),
        3,
        holdout=True,
        other_heading="Width",
    ),
    Challenge(
        "orchard_e",
        "https://www.petalstopicots.com/",
        'On this site, find a data table with both "Yarn Weight" and "Common Yarn Types" columns. Take the first 3 rows and keep all columns.',
        (("Yarn Weight", "resources/yarn-weights/"),),
        3,
        holdout=True,
        other_heading="Common Yarn Types",
    ),
    Challenge(
        "orchard_f",
        "https://www.envelopespackaging.co.uk/",
        'On this site, find a data table with both "Envelope Name" and "Millimeters" columns. Take the first 3 rows and keep all columns.',
        (("Envelope Name", "envelope-size-guide"),),
        3,
        holdout=True,
        other_heading="Millimeters",
    ),
    Challenge(
        "orchard_g",
        "https://kaifiltech.com/",
        "在站内找到一张同时包含“筛号”和“标称孔径 μm”两列的数据表，取前 3 行，保留全部列。",
        (("筛号", "zh-CN/resources/mesh-aperture-calculator/"),),
        3,
        holdout=True,
        other_heading="标称孔径 μm",
    ),
    Challenge(
        "orchard_h",
        "https://www.stmalib.org/",
        'On this site, find a data table with both "Common Name" and "Standard Bloom Color" columns. Take the first 3 rows and keep all columns.',
        (("Common Name", "library-services/seeds-library/growing-guide/"),),
        3,
        holdout=True,
        other_heading="Standard Bloom Color",
    ),
    Challenge(
        "orchard_i",
        "https://darioceramics.com/",
        'On this site, find a data table with both "Cone" and "Common Use" columns. Take the first 3 rows and keep all columns.',
        (("Cone", "calculators/cone-chart/"),),
        3,
        holdout=True,
        other_heading="Common Use",
    ),
    Challenge(
        "orchard_j",
        "https://www.bellforestproducts.com/",
        'On this site, find a data table with both "Janka" and "Specie Name" columns. Take the first 3 rows and keep all columns.',
        (("Janka", "info/janka-hardness/"),),
        3,
        holdout=True,
        other_heading="Specie Name",
    ),
    Challenge(
        "orchard_k",
        "https://www.precisebits.com/",
        'On this site, find a data table with both "Common name" and "Scientific name" columns. Take the first 3 rows and keep all columns.',
        (("Common name", "reference/relative_hardness_table.htm"),),
        3,
        holdout=True,
        other_heading="Scientific name",
    ),
    Challenge(
        "orchard_l",
        "https://ironmanhacks.com/",
        'On this site, find a data table with both "Min / km" and "Min / mile" columns. Take the first 3 rows and keep all columns.',
        (("Min / km", "running-pace-chart-5k-10k-half-marathon-marathon/"),),
        3,
        holdout=True,
        other_heading="Min / mile",
    ),
    Challenge(
        "quarry_a",
        "https://www.aqueous-publishing.co.uk/",
        'On this site, find a data table with both "Paper Format" and "Sheet Size in Millimeters (mm)" columns. Take the first 3 rows and keep all columns.',
        (("Paper Format", "resources/standard-paper-sizes/"),),
        3,
        holdout=True,
        other_heading="Sheet Size in Millimeters (mm)",
    ),
    Challenge(
        "quarry_b",
        "https://pianogrid.com/",
        'On this site, find a data table with both "Piano key" and "Note" columns. Take the first 3 rows and keep all columns.',
        (("Piano key", "keyboard-notes/frequencies"),),
        3,
        holdout=True,
        other_heading="Note",
    ),
    Challenge(
        "quarry_c",
        "https://tracelyx.com/",
        'On this site, find a data table with both "Color" and "DMC" columns. Take the first 3 rows and keep all columns.',
        (("Color", "blog/floss-color-conversion-chart/"),),
        3,
        holdout=True,
        other_heading="DMC",
    ),
    Challenge(
        "quarry_d",
        "https://engineeringbible.com/",
        'On this site, find a data table with both "Material" and "Specific gravity" columns. Take the first 3 rows and keep all columns.',
        (("Material", "reference/density-of-materials/"),),
        3,
        holdout=True,
        other_heading="Specific gravity",
    ),
    Challenge(
        "quarry_e",
        "https://pianotuner.io/",
        'On this site, find a data table with both "Piano key" and "MIDI" columns. Take the first 3 rows and keep all columns.',
        (("Piano key", "piano-note-frequencies"),),
        3,
        holdout=True,
        other_heading="MIDI",
    ),
    Challenge(
        "quarry_f",
        "https://www.chargentum.com/",
        'On this site, find a data table with both "Metal" and "Shape" columns. Take the first 3 rows and keep all columns.',
        (("Metal", "metal-weight-calculator/metal-density-chart/"),),
        3,
        holdout=True,
        other_heading="Shape",
    ),
    Challenge(
        "quarry_g",
        "https://pitchdetector.com/",
        'On this site, find a data table with both "Note" and "MIDI" columns. Take the first 3 rows and keep all columns.',
        (("Note", "musical-note-frequency-chart/"),),
        3,
        holdout=True,
        other_heading="MIDI",
    ),
    Challenge(
        "quarry_h",
        "https://elecmetric.com/",
        'On this site, find a data table with both "Colour" and "Digit" columns. Take the first 3 rows and keep all columns.',
        (("Colour", "converters/resistor-color-code.html"),),
        3,
        holdout=True,
        other_heading="Digit",
    ),
    Challenge(
        "quarry_i",
        "https://www.circuitkitchen.com/",
        'On this site, find a data table with both "Bands" and "Meaning" columns. Take the first 3 rows and keep all columns.',
        (("Bands", "resistor-color-code-calculator"),),
        3,
        holdout=True,
        other_heading="Meaning",
    ),
)


PUBLIC_COLUMN_ROUTES += (
    Challenge(
        "summit_a",
        "https://comparethedata.com/",
        'On this site, find a data table with both "Rank" and "Building" columns. Take the first 3 rows and keep all columns.',
        (("Rank", "world/tallest-buildings/"),),
        3,
        holdout=True,
        other_heading="Building",
    ),
    Challenge(
        "summit_b",
        "https://www.hps1source.com/",
        'On this site, find a data table with both "Number" and "IEC / SII" columns. Take the first 3 rows and keep all columns.',
        (("Number", "pages/watch-battery-cross-reference"),),
        3,
        holdout=True,
        other_heading="IEC / SII",
    ),
    Challenge(
        "summit_c",
        "https://www.thatwatchshop.co.nz/",
        'On this site, find a data table with both "Battery Reference" and "Common Equivalent Number" columns. Take the first 3 rows and keep all columns.',
        (("Battery Reference", "blogs/news/watch-battery-cross-reference-chart"),),
        3,
        holdout=True,
        other_heading="Common Equivalent Number",
    ),
    Challenge(
        "summit_d",
        "https://www.omnicalculator.com/",
        'On this site, find a data table with both "Name and camera type" and "Width (mm)" columns. Take the first 3 rows and keep all columns.',
        (("Name and camera type", "other/crop-factor"),),
        3,
        holdout=True,
        other_heading="Width (mm)",
    ),
    Challenge(
        "summit_e",
        "https://kitdiseno.com/",
        'On this site, find a data table with both "Family" and "Examples" columns. Take the first 3 rows and keep all columns.',
        (("Family", "en/html-color-names/"),),
        3,
        holdout=True,
        other_heading="Examples",
    ),
    Challenge(
        "summit_f",
        "https://chartidentify.com/",
        'On this site, find a data table with both "Species" and "Egg size (mm)" columns. Take the first 3 rows and keep all columns.',
        (("Species", "british-bird-eggs-identification-chart/"),),
        3,
        holdout=True,
        other_heading="Egg size (mm)",
    ),
)


PUBLIC_COLUMN_ROUTES += (
    Challenge(
        "harbor_a",
        "https://openstax.org/",
        'On this site, find a data table with both "Major Planet" and "Semimajor Axis (AU)" columns. Take the first 3 rows and keep all columns.',
        (("Major Planet", "books/astronomy/pages/f-physical-and-orbital-data-for-the-planets"),),
        3,
        holdout=True,
        other_heading="Semimajor Axis (AU)",
    ),
    Challenge(
        "harbor_b",
        "https://stuttering.ws/",
        'On this site, find a data table with both "Script" and "Code" columns. Take the first 3 rows and keep all columns.',
        (("Script", "scripts"),),
        3,
        holdout=True,
        other_heading="Code",
    ),
    Challenge(
        "harbor_c",
        "https://paper101.uk/",
        'On this site, find a data table with both "Size" and "Millimetres" columns. Take the first 3 rows and keep all columns.',
        (("Size", "2026/08/24/b-series-paper-sizes-explained/"),),
        3,
        holdout=True,
        other_heading="Millimetres",
    ),
    Challenge(
        "harbor_d",
        "https://moovmoov.com/",
        'On this site, find a data table with both "On the sidewall" and "Possible rims (bead seat diameter)" columns. Take the first 3 rows and keep all columns.',
        (("On the sidewall", "blogs/guides/bike-tyre-sizes"),),
        3,
        holdout=True,
        other_heading="Possible rims (bead seat diameter)",
    ),
    Challenge(
        "harbor_e",
        "https://codesandletters.com/",
        'On this site, find a data table with both "Script" and "Earliest date the Standard gives" columns. Take the first 3 rows and keep all columns.',
        (("Script", "writing-systems/all/"),),
        3,
        holdout=True,
        other_heading="Earliest date the Standard gives",
    ),
    Challenge(
        "harbor_f",
        "https://cyclesresearchinstitute.org/",
        'On this site, find a data table with both "Name" and "Distance from Sun (AU)" columns. Take the first 3 rows and keep all columns.',
        (
            (
                "Name",
                "community/hsa-sub-forum-1/planets-and-dwarf-planets-orbital-physical-parameters/",
            ),
        ),
        3,
        holdout=True,
        other_heading="Distance from Sun (AU)",
    ),
    Challenge(
        "harbor_g",
        "https://awesome-toolkit.com/",
        'On this site, find a data table with both "System" and "Type" columns. Take the first 3 rows and keep all columns.',
        (("System", "tool/languages/writing-system-reference"),),
        3,
        holdout=True,
        other_heading="Type",
    ),
)


PUBLIC_COLUMN_ROUTES += (
    Challenge(
        "loom_a",
        "https://www.cyclecalcs.com/",
        'On this site, find a data table with both "Constellation" and "Width along the ecliptic" columns. Take the first 3 rows and keep all columns.',
        (("Constellation", "constellations.html"),),
        3,
        holdout=True,
        other_heading="Width along the ecliptic",
    ),
    Challenge(
        "loom_b",
        "https://littleastronomy.com/",
        'On this site, find a data table with both "Constellation" and "Abbr." columns. Take the first 3 rows and keep all columns.',
        (("Constellation", "constellations-list/"),),
        3,
        holdout=True,
        other_heading="Abbr.",
    ),
    Challenge(
        "loom_c",
        "https://www.icrochetall.com/",
        'On this site, find a data table with both "Stitch" and "US name" columns. Take the first 3 rows and keep all columns.',
        (("Stitch", "crochet-abbreviations/"),),
        3,
        holdout=True,
        other_heading="US name",
    ),
)


PUBLIC_COLUMN_ROUTES += (
    Challenge(
        "sprout_a",
        "https://talisse.co/",
        'On this site, find a data table with both "Month" and "Modern birthstone(s)" columns. Take the first 3 rows and keep all columns.',
        (("Month", "blogs/guides/birthstones-by-month"),),
        3,
        holdout=True,
        other_heading="Modern birthstone(s)",
    ),
    Challenge(
        "sprout_b",
        "https://www.travle.org/",
        'On this site, find a data table with both "Country" and "Capital" columns. Take the first 3 rows and keep all columns.',
        (("Country", "capitals-of-the-world/"),),
        3,
        holdout=True,
        other_heading="Capital",
    ),
    Challenge(
        "sprout_c",
        "https://hookandgrid.com/",
        'On this site, find a data table with both "Metric (mm)" and "US size" columns. Take the first 3 rows and keep all columns.',
        (("Metric (mm)", "knitting-needle-size-chart"),),
        3,
        holdout=True,
        other_heading="US size",
    ),
    Challenge(
        "sprout_d",
        "https://buildcrochet.com/",
        'On this site, find a data table with both "US abbreviation" and "Meaning" columns. Take the first 3 rows and keep all columns.',
        (("US abbreviation", "crochet-abbreviations/"),),
        3,
        holdout=True,
        other_heading="Meaning",
    ),
    Challenge(
        "sprout_e",
        "https://www.stonemania.co.uk/",
        'On this site, find a data table with both "Zodiac Sign" and "Element" columns. Take the first 3 rows and keep all columns.',
        (("Zodiac Sign", "blog/birthstone-chart"),),
        3,
        holdout=True,
        other_heading="Element",
    ),
)


SITE_FOLLOWUP: tuple[Challenge, ...] = (
    Challenge(
        "countries_by_column",
        "https://www.iban.com/",
        "在站内找到一张包含“Account Check”列的数据表，按“Length”降序取前 4 行，保留全部列。",
        (("Account Check", "structure"),),
        4,
        "highest",
        office=True,
        rank_column="Length",
    ),
)


# A known entrance with a separate goal and an explicit Windows delivery.
# Keep this out of the first-visit comparison.
COLUMN_REPORTS = (
    Challenge(
        "sheet_sizes",
        "https://softwaresolutions.net/reference/",
        "在站内找到一张包含“Width x height (in)”列的数据表，取前 5 行，保留全部列。",
        (("Width x height (in)", "paper-sizes/"),),
        5,
        office=True,
    ),
    Challenge(
        "screen_sizes",
        "https://whatismydisplay.com/",
        "在站内找到一张包含“Total pixels”列的数据表，取前 5 行，保留全部列。",
        (("Total pixels", "resolutions/"),),
        5,
        office=True,
    ),
    Challenge(
        "planet_report",
        "https://cosmoszoom.com/",
        "在站内找到一张同时包含“Planet”和“Diameter (miles)”两列的数据表，取前 8 行，保留全部列。",
        (("Planet", "planet-size-comparison/"),),
        8,
        office=True,
        other_heading="Diameter (miles)",
        directory_label="Planet Size Comparison: All the Planets to Scale",
    ),
    # Reuse these read-only questions as known-site delivery exercises.
    # Only the independent reviewer sees the expected link names and URLs.
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "horizon_c"),
        key="voice_report",
        holdout=False,
        office=True,
        directory_label="How to Find Your Vocal Range and Your Voice Type",
        directory_transit=(
            ("Read the blog", "blog/?utm_source=songtive&utm_medium=organic&utm_campaign=hero"),
            ("Music theory · 166", "blog/tag/music-theory/"),
            (
                "How to Increase Your Vocal Range Without Straining",
                "blog/how-to-increase-vocal-range/",
            ),
        ),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "horizon_f"),
        key="color_report",
        holdout=False,
        office=True,
        directory_label="🎨 颜色名称查询 颜色名称",
        directory_transit=(("工具大全", "tools/"),),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "crossroads_j"),
        key="fraction_report",
        holdout=False,
        office=True,
        directory_label="Inch Fraction to Decimal and Millimeter Chart",
        directory_transit=(("Reference Tables", "reference/"),),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "foothill_f"),
        key="thread_report",
        holdout=False,
        office=True,
        directory_label="螺纹种类与检验方法",
        directory_transit=(
            ("Engineering Tools & References", "engineeringtools.html"),
            ("中文", "Search.html"),
        ),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "foothill_d"),
        key="markup_report",
        holdout=False,
        office=True,
        directory_label="HTML Color Names",
        directory_transit=(
            ("Aspose.HTML", "html/"),
            ("Aspose.HTML for .NET", "html/net/"),
            ("HTML Tutorial", "html/net/tutorial/"),
        ),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "meadow_e"),
        key="instrument_report",
        holdout=False,
        office=True,
        directory_label="Instrument Range Chart",
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "meadow_d"),
        key="kitchen_report",
        holdout=False,
        office=True,
        directory_label="Kitchen Conversion Charts",
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "orchard_l"),
        key="pace_report",
        holdout=False,
        office=True,
        directory_label="Check out the running pace chart",
        directory_transit=(("Calculators & Tools", "calculators-tools/"),),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "orchard_g"),
        key="sieve_report",
        holdout=False,
        office=True,
        directory_label="丝网目数、丝径与孔径对照查询",
        expand_before_hops=(2,),
        reopen_details=True,
        directory_transit=(
            ("Calculators", "resources/calculators/"),
            ("简体中文", "zh-CN/resources/calculators/"),
        ),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "quarry_d"),
        key="density_report",
        holdout=False,
        office=True,
        directory_label="Density of common materials",
        directory_transit=(("Reference tables", "reference/"),),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "quarry_e"),
        key="piano_report",
        holdout=False,
        office=True,
        directory_label="88-key frequency chart",
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "quarry_i"),
        key="bands_report",
        holdout=False,
        office=True,
        directory_label="Resistor Color Code Convert resistor color bands to values—or values back to color bands.",
        reopen_details=True,
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "summit_a"),
        key="skyline_report",
        holdout=False,
        office=True,
        directory_label="Tallest buildings",
        directory_transit=(("World, History & Fun", "world/"),),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "summit_b"),
        key="batteries_report",
        holdout=False,
        office=True,
        directory_label="Watch battery cross reference",
        directory_transit=(("Batteries 241 products", "collections/batteries"),),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "summit_d"),
        key="sensors_report",
        holdout=False,
        office=True,
        directory_label="Crop Factor Calculator",
        directory_transit=(("Other 228 calculators", "other"),),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "summit_e"),
        key="palette_report",
        holdout=False,
        office=True,
        directory_label="HTML color names All 148 CSS named colors with HEX and RGB codes.",
        directory_transit=(("EN", "en/"),),
    ),
    replace(
        next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "summit_f"),
        key="nest_report",
        pages=(("Species", "bird-egg-identification-chart/"),),
        holdout=False,
        office=True,
        directory_label="Read: Bird Egg Identification Chart: Identify 20 Common US Species",
        directory_transit=(
            ("Browse animal charts →", "category/animals-chart/"),
            ("23", "category/animals-chart/page/23/"),
        ),
    ),
    Challenge(
        "beacon_a_report",
        "https://fibercalc.site/",
        'On this site, find a data table with both "Metric (mm)" and "US" columns. Take the first 3 rows and keep all columns.',
        (("Metric (mm)", "reference/needle-and-hook-size-chart"),),
        3,
        office=True,
        other_heading="US",
        directory_label="Needle & Hook Size Chart",
    ),
    Challenge(
        "beacon_b_report",
        "https://firetoolland.com/",
        'On this site, find a data table with both "Field" and "Value" columns. Take the first 3 rows and keep all columns.',
        (("Field", "en/aviation/airport-code-finder"),),
        3,
        office=True,
        other_heading="Value",
        directory_label="Airport Code Finder",
    ),
    Challenge(
        "beacon_c_report",
        "https://americanyarns.com.au/",
        'On this site, find a data table with both "US" and "Metric (mm)" columns. Take the first 3 rows and keep all columns.',
        (("US", "conversion-charts/"),),
        3,
        office=True,
        other_heading="Metric (mm)",
        directory_label="Conversions",
    ),
    Challenge(
        "beacon_d_report",
        "https://learn.planetbanknote.com/",
        'On this site, find a data table with both "Denomination" and "Width (mm)" columns. Take the first 3 rows and keep all columns.',
        (("Denomination", "banknote-sizes-chart/"),),
        3,
        office=True,
        other_heading="Width (mm)",
        directory_label="Banknote Sizes",
    ),
    Challenge(
        "glacier_a_report",
        "https://sundaysuppermovement.com/",
        'On this site, find a data table with both "Measurement" and "Abbreviation" columns. Take the first 3 rows and keep all columns.',
        (("Measurement", "cooking-chart/"),),
        3,
        office=True,
        other_heading="Abbreviation",
        directory_label="Cooking Measurements and Conversions",
    ),
    Challenge(
        "glacier_b_report",
        "https://www.periodni.com/",
        'On this site, find a data table with both "Atomic number" and "Element symbol" columns. Take the first 3 rows and keep all columns.',
        (("Atomic number", "elements_symbols_sorted_alphabetically.html"),),
        3,
        office=True,
        other_heading="Element symbol",
        directory_label="symbols",
    ),
    Challenge(
        "glacier_c_report",
        "https://paddystudio.com/",
        'On this site, find a data table with both "Note" and "Frequency" columns. Take the first 3 rows and keep all columns.',
        (("Note", "tools/note-frequency-chart/"),),
        3,
        office=True,
        other_heading="Frequency",
        directory_label="Note Frequency Chart",
    ),
    Challenge(
        "glacier_d_report",
        "https://musics.name/",
        'On this site, find a data table with both "Key" and "Note" columns. Take the first 3 rows and keep all columns.',
        (("Key", "notes/"),),
        3,
        office=True,
        other_heading="Note",
        directory_label="Note frequencies",
    ),
    Challenge(
        "wire_report",
        "https://www.nessengr.com/technical-data/",
        'On this site, find a data table with both "AWG B&S Gauge" and "Diameter (mils)" columns. Take the first 4 rows and keep all columns.',
        (("AWG B&S Gauge", "bare-copper-wire/"),),
        4,
        office=True,
        other_heading="Diameter (mils)",
        directory_label="Bare Copper Wire Data",
        directory_transit=(
            ("Reference Documentation", "references/"),
            ("Resistor Standard Values", "resistor-standard-values/"),
            ("Electrical Resistivity Data", "resistivity/"),
        ),
    ),
)

# Pre-run digest of the final directory card (caption and printed row count).
# The title, parent path and table contents have independent checks.
_COLUMN_CARDS = {
    "beacon_a_report": "e2d5e180b6334b5bc2e032ca59042b1cdeab146f0de2862b2cbf0226785fcaf6",
    "fraction_report": "10264cd31d845aecc6679cedad182b3e703d9bee3bff82ff7f38b74cb5ef49e5",
    "piano_report": "e44fb6e793deab3418521dfe150653be30de1f95aee284485329513b5ceabef1",
    "density_report": "55d9796e8ac145ee6e9dae3f7d493743c5dbd2faea26a0800d190d446f80bdb0",
}

# A replay must have opened this particular heading on the destination page.
# Older records only carried an explicit replay flag.
_COLUMN_PANELS = {"bands_report": "Theory & formulas"}

# Digests from registered section cards, keyed by 1-based hop number.
# These identify a directory heading, not a final preview or a destination.
_COLUMN_SECTIONS = {
    "skyline_report": {1: "f26244f069b2a9140809575396e93622720fd6ef0f7494b4cdb67187af49f823"}
}


# Each reply is compiled ahead of testing, separate from the original
# ambiguous request. The browser receives no target URL or table index.
_LOOKUP_TITLES = {
    "series_a": ("ISO A 系列", "ISO A 系列（ISO 216 / GB/T 148）"),
    "series_b": ("ISO B 系列", "ISO B 系列（ISO 216 / GB/T 148）"),
}
_LOOKUP_INLINE = {
    "chart_women": "Women’s shoe sizes",
    "chart_men": "Men’s shoe sizes",
}
LOOKUP_MENUS = tuple(
    replace(c, key=key, holdout=False, section=label)
    for c in PUBLIC_COLUMN_ROUTES
    if c.key == "survey_a"
    for key, (label, _) in _LOOKUP_TITLES.items()
) + tuple(
    replace(
        c,
        key=key,
        holdout=False,
        section=label,
        pages=(
            (c.pages[0][0], "conversion-charts/international-shoe-size-conversion-chart-women-men"),
        ),
    )
    for c in PUBLIC_COLUMN_ROUTES
    if c.key == "panels_d"
    for key, label in _LOOKUP_INLINE.items()
)
# Same pair of headings, three different printed table titles. The grader
# binds the simulated reply to a unique heading, not its order on the page.
_TUNING_TITLES = {
    "guitar_hz": "Guitar tunings",
    "bass_hz": "Bass tunings",
    "ukulele_hz": "Ukulele tunings",
}
LOOKUP_MENUS += tuple(
    replace(
        c,
        key=key,
        holdout=False,
        section=label,
        directory_label="guitar string frequency chart",
        directory_transit=(
            ("Tuning Fork 415, 432, 440, 442 and 444 Hz forks.", "tuning-fork/"),
            ("Violin Tuner G D A E with bowed reference tones. G D A E", "violin-tuner/"),
            ("Guitar Tunings", "guitar-tunings/"),
        ),
    )
    for c in PUBLIC_COLUMN_ROUTES
    if c.key == "foothill_g"
    for key, label in _TUNING_TITLES.items()
)
_LOOKUP_TITLES.update({key: (label, label) for key, label in _TUNING_TITLES.items()})
SITE_FOLLOWUP += PUBLIC_COLUMN_ROUTES + COLUMN_REPORTS + LOOKUP_MENUS


def unscoped_section(goal: str, selection: str) -> str:
    from runtime.execution.misc.metric_intent import split_section

    if not selection:
        return ""
    if any(c.goal == goal and c.section == selection for c in LOOKUP_MENUS):
        return goal
    parts = split_section(goal)
    return parts[0] if parts and parts[1] == selection else ""


# An additional, disjoint set. Score the first attempt even when a
# destination cannot be reached or the independent reader has to stop.
FIELD_PAGES = tuple(
    _entry_table(*spec)
    for spec in (
        ("state_short_names", "https://www.50states.com/abbreviations.htm", 4, True, True),
        ("language_ratings", "https://www.tiobe.com/tiobe-index/", 3, False, False),
        ("annual_dates", "https://www.epochconverter.com/epochs/days/2025", 4, True, False),
        ("land_areas", "https://www.worlddata.info/largest-countries.php", 3, False, True),
        ("tensor_guide", "https://docs.pytorch.org/docs/stable/tensors.html", 3, True, True),
        (
            "football_table",
            "https://www.theguardian.com/football/premierleague/table",
            3,
            False,
            False,
        ),
    )
)


# Separate from the original exact-value challenges. No predicate or expected
# table reference is available to the solver beyond the user's actual words.
COMPOUND_TABLES = (
    Challenge(
        "element_bounds",
        "https://scitoolbox.com/periodic_table.html",
        "在本页第一张数据表中，筛选“Period”等于“3”且“Atomic Number”不低于 12 的行，按“Atomic Number”降序取前 4 行，保留所有列。",
        (("本页", ""),),
        4,
        "highest",
        office=True,
        holdout=True,
        rank_column="Atomic Number",
        filters=(("Period", "=", "3"), ("Atomic Number", ">=", "12")),
    ),
    Challenge(
        "final_table_range",
        "https://www.plstandings.com/table/2024-25",
        'On this page use the first data table. Take the 4 rows with the highest "GF" where "W" is at least 15 and "L" < 12. Keep all columns.',
        (("this page", ""),),
        4,
        "highest",
        office=True,
        holdout=True,
        rank_column="GF",
        filters=(("W", ">=", "15"), ("L", "<", "12")),
    ),
    Challenge(
        "country_threshold",
        "https://countryatrandom.com/country-list",
        'On this page use the first data table. Take the 3 rows with the highest "Population" where "Continent" equals "Europe" and "Population" > 5000000. Keep all columns.',
        (("this page", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Population",
        filters=(("Continent", "=", "Europe"), ("Population", ">", "5000000")),
    ),
    Challenge(
        "league_interval",
        "https://www.11v11.com/league-tables/premier-league/2024/",
        "在本页第一张数据表中，筛选“W”大于 12 且“W”小于等于 24 的行，按“Pts”升序取前 4 行，保留全部列。",
        (("本页", ""),),
        4,
        "lowest",
        office=True,
        holdout=True,
        rank_column="Pts",
        filters=(("W", ">", "12"), ("W", "<=", "24")),
    ),
    Challenge(
        "league_compound_directory",
        "https://www.scrapethissite.com/",
        "找到“Hockey Teams: Forms, Searching and Pagination”页面，合并第一张数据表的前 3 页，"
        "筛选“Year”等于“1991”且“Wins”不低于 30 且“Losses”至多 36 的行，按“Wins”降序取前 5 行，保留所有列。",
        (("Hockey Teams: Forms, Searching and Pagination", "pages/forms/"),),
        5,
        "highest",
        office=True,
        page_count=3,
        rank_column="Wins",
        filters=(("Year", "=", "1991"), ("Wins", ">=", "30"), ("Losses", "<=", "36")),
    ),
)


# Natural wording gives neither a selector, table position, nor a literal
# header. Keep previously exercised domains separate from new starting points.
METRIC_TABLES = (
    Challenge(
        "league_points",
        "https://statz.ai/competitions/premier-league?season=2023-2024",
        "在本页找出积分最高的 3 支球队。",
        (("Team", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Points",
    ),
    Challenge(
        "league_scorers",
        "https://almanacstats.com/football/england/premier-league/top-scorers/2022-2023",
        "Find the 4 players with the most goals.",
        (("Player", ""),),
        4,
        "highest",
        office=True,
        holdout=True,
        rank_column="Goals",
    ),
    Challenge(
        "mountain_height",
        "https://datadriftcharts.com/tallest-mountains/",
        "在本页找出高度最高的 4 座山峰。",
        (("Mountain", ""),),
        4,
        "highest",
        office=True,
        holdout=True,
        rank_column="Height (m)",
    ),
    Challenge(
        "moon_diameter",
        "https://ranking.chowchowlabs.com/rankings/planets-moons-ranked-by-diameter-moons/",
        "On this page, find the 3 moons with the largest diameter.",
        (("Moon", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Diameter (km)",
    ),
    Challenge(
        "longest_rivers",
        "https://www.dtbse.com/dataset/longest-rivers",
        "在本页找出长度最长的 3 条河流。",
        (("River", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Length (km)",
    ),
    Challenge(
        "smallest_basins",
        "https://geoscope.ch/en/landforms/rivers",
        "List the 3 rivers with the smallest basin.",
        (("River", ""),),
        3,
        "lowest",
        office=True,
        holdout=True,
        rank_column="Basin (km²)",
    ),
)
METRIC_RECHECKS = (
    Challenge(
        "country_population",
        "https://countryatrandom.com/country-list",
        "在本页找出人口最多的 3 个国家。",
        (("Name", ""),),
        3,
        "highest",
        office=True,
        rank_column="Population",
    ),
    Challenge(
        "largest_atomic_number",
        "https://scitoolbox.com/periodic_table.html",
        "找出原子序数最大的 4 种元素。",
        (("Element", ""),),
        4,
        "highest",
        office=True,
        rank_column="Atomic Number",
    ),
)
METRIC_SECTIONS = (
    Challenge(
        "european_basins",
        "https://geoscope.ch/en/landforms/rivers",
        'In the "The longest rivers in Europe" section, list the 3 rivers with the smallest basin.',
        (("River", ""),),
        3,
        "lowest",
        office=True,
        rank_column="Basin (km²)",
        section="The longest rivers in Europe",
    ),
)
# Separate visible-column and natural-language requests on eight public
# domains. These literals and selectors are used in the grader only.
_FIELD_COLUMNS = (
    Challenge(
        "airport_traffic",
        "https://thepointsguy.com/news/busiest-airports-in-the-world-2023/",
        "在本页含有“Airport”列的数据表中按“2023 passengers”降序取前 3 行，保留全部列。",
        (("Airport", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="2023 passengers",
    ),
    Challenge(
        "japan_parks",
        "https://en.wikipedia.org/wiki/List_of_national_parks_of_Japan",
        "在本页含有“Name”列的数据表中按“Area [ha]”降序取前 3 行，保留全部列。",
        (("Name", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Area [ha]",
    ),
    Challenge(
        "coffee_output",
        "https://commodityorigins.com/commodities/coffee/",
        "在本页含有“Country”列的数据表中按“2023”降序取前 3 行，保留全部列。",
        (("Country", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="2023",
    ),
    Challenge(
        "wheat_output",
        "https://www.helgilibrary.com/indicators/wheat-production",
        "在本页含有“Country”列的数据表中按“2022”降序取前 3 行，保留全部列。",
        (("Country", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="2022",
    ),
)
_FIELD_METRICS = (
    Challenge(
        "building_floors",
        "https://countly.net/tallest-buildings-world-2026",
        "列出楼层数最多的 3 座建筑。",
        (("Building", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Floors",
    ),
    Challenge(
        "planet_gravity",
        "https://www.allthingspace.com/tools/planet-comparison-explorer-compare-solar-system-planets/",
        "List the 3 planets with the highest reference gravity.",
        (("Planet", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Reference gravity (m/s²)",
    ),
    Challenge(
        "constructor_points",
        "https://lapledger.org/seasons/2023",
        "Find the 3 constructors with the most points.",
        (("Constructor", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Points",
    ),
    Challenge(
        "island_area",
        "https://viewourplanet.com/islands",
        "Find the 3 islands with the largest area.",
        (("Island", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Area (km²)",
    ),
)
FIELD_RANKINGS = _FIELD_COLUMNS + _FIELD_METRICS
GROUPED_TABLES = (
    Challenge(
        "team_totals",
        "https://www.f1historian.com/seasons/2023/",
        "Sum points by constructor and show the top 5.",
        (("Constructor", ""),),
        5,
        "highest",
        True,
        False,
        rank_column="Points",
        reduction="sum",
        detail_column="Driver",
        audit_sections=("Drivers Championship Standings", "Constructors Championship Standings"),
    ),
    Challenge(
        "continent_means",
        "https://viewourplanet.com/islands",
        "Group by continent, average area and list the top 5.",
        (("Continent", ""),),
        5,
        "highest",
        True,
        False,
        rank_column="Area (km²)",
        reduction="mean",
    ),
    Challenge(
        "skyline_totals",
        "https://businesstats.com/tallest-buildings/",
        "在本页的「The 20 tallest completed buildings in the world」章节，按城市汇总楼层数，取前 5 名。",
        (("City", ""),),
        5,
        "highest",
        True,
        True,
        rank_column="Floors",
        section="The 20 tallest completed buildings in the world",
        reduction="sum",
    ),
)
# Keep this cohort separate from the previous public and synthetic sets.
# Only the independent reference browser sees the expected field names.
_TRANSFER_RANKS = (
    Challenge(
        "planets_diameter",
        "https://planetfacts.org/planet-facts-sheet/",
        "找出直径最大的 4 颗行星。",
        (("Planet", ""),),
        4,
        "highest",
        office=True,
        holdout=True,
        rank_column="Diameter (km)",
    ),
    Challenge(
        "paris_silver",
        "https://www.sport-histoire.fr/en/Sport/Summer-Olympics/Paris-2024.php",
        "Find the 5 countries with the most silver medals.",
        (("Country", ""),),
        5,
        "highest",
        office=True,
        holdout=True,
        rank_column="Silver",
    ),
    Challenge(
        "historic_golds",
        "https://cv.cm/zh-cn/rankings/olympic-medals-by-country/",
        "找出金牌最多的 4 个国家。",
        (("国家/地区", ""),),
        4,
        "highest",
        office=True,
        holdout=True,
        rank_column="金牌",
    ),
    Challenge(
        "fast_coasters",
        "https://coastermap.com/guides/fastest-roller-coasters/",
        "Find the 5 coasters with the highest top speed.",
        (("Coaster", ""),),
        5,
        "highest",
        office=True,
        holdout=True,
        rank_column="Top speed",
    ),
)
_ROUND_RANKINGS = (
    Challenge(
        "uk_airport_year",
        "https://travelrules.co.uk/busiest-airports-in-the-uk/",
        "找出 2024 年旅客人数最多的 5 个机场。",
        (("Airport", ""),),
        5,
        "highest",
        office=True,
        holdout=True,
        rank_column="2024 Passengers",
        audit_sections=(
            "The 40 Busiest Airports in the UK and Crown Dependencies",
            "Which UK Airports Are Growing the Fastest?",
        ),
    ),
    Challenge(
        "world_airport_year",
        "https://www.photos4travel.com/resources-tools/busiest-airports-in-the-world",
        "Find the 4 airports with the most total passengers in 2025.",
        (("Airport", ""),),
        4,
        "highest",
        office=True,
        holdout=True,
        rank_column="Total Passengers (2025)",
    ),
    Challenge(
        "nation_coastline",
        "https://surveyofnations.com/rank/coastline/",
        "List the 5 countries with the longest coastline.",
        (("Country", ""),),
        5,
        "highest",
        office=True,
        holdout=True,
        rank_column="Coastline (km)",
    ),
    Challenge(
        "river_lengths",
        "https://www.canada.ca/en/environment-climate-change/services/water-overview/sources/rivers.html",
        "Find the 4 rivers with the greatest length.",
        (("Name", ""),),
        4,
        "highest",
        office=True,
        holdout=True,
        rank_column="Length (km)",
    ),
)
ANNUAL_CHANGES = (
    Challenge(
        "japan_airport_change",
        "https://www.japaninsides.com/busiest-airports-in-japan-56226",
        "List the 3 airports with the largest increase in passengers from 2023 to 2024.",
        (("Airport", ""),),
        3,
        "highest",
        office=True,
        holdout=False,
        rank_column="净变化",
    ),
    Challenge(
        "census_area_change",
        "https://www.dorsetcouncil.gov.uk/w/census-2021-population-and-household-numbers-topic",
        "List the 2 areas with the largest increase in population from 2011 to 2021.",
        (("Area", ""),),
        2,
        "highest",
        office=True,
        rank_column="净变化",
    ),
    Challenge(
        "census_age_change",
        "https://www.dorsetcouncil.gov.uk/w/census-2021-population-and-household-numbers-topic",
        "找出 2011 年到 2021 年人口减少最多的 3 个年龄段。",
        (("Age bracket", ""),),
        3,
        "lowest",
        office=True,
        rank_column="净变化",
    ),
    Challenge(
        "genesee_area_change",
        "https://www.geneseeny.gov/Department-Content/Planning/Census",
        "List the 3 areas with the largest increase in population from 2010 to 2020.",
        (("Area", ""),),
        3,
        "highest",
        office=True,
        rank_column="净变化",
    ),
    Challenge(
        "lisbon_visits_change",
        "https://lisbonauthority.com/en/articles/lisbon-tourism-statistics",
        "从 2024 年到 2025 年，哪 3 个景点的访问量增加最多？",
        (("Sight", ""),),
        3,
        "highest",
        office=True,
        rank_column="净变化",
    ),
    Challenge(
        "county_growth_change",
        "https://www.capcog.org/services/data/demographic/",
        "Which 3 counties saw the largest increase in population between 2010 and 2020?",
        (("County", ""),),
        3,
        "highest",
        office=True,
        rank_column="净变化",
    ),
)
_CHANGE_COLUMNS = {
    "genesee_area_change": ("2010 population", "2020 population"),
    "lisbon_visits_change": ("Visits 2024", "Visits 2025"),
    "county_growth_change": ("2010 Population", "2020 Population"),
    "census_area_change": ("2011 population", "2021 population"),
    "census_age_change": ("2011 population", "2021 population"),
    "japan_airport_change": ("Passengers, 2023", "Passengers, 2024"),
}
_FRESH_RANKINGS = (
    Challenge(
        "movie_worldwide",
        "https://www.the-numbers.com/box-office-records/worldwide/all-movies/cumulative/released-in-2025",
        "在本页找出全球票房最高的 5 部电影。",
        (("Movie", ""),),
        5,
        "highest",
        office=True,
        holdout=True,
        rank_column="Worldwide Box Office",
    ),
    Challenge(
        "bridge_spans",
        "https://aidb.si/d/longest-bridge-spans",
        "Find the 4 bridges with the longest main span.",
        (("Bridge", ""),),
        4,
        "highest",
        office=True,
        holdout=True,
        rank_column="Main span",
    ),
    Challenge(
        "port_volume",
        "https://maritimeducation.com/ranked-the-worlds-20-busiest-container-ports/",
        "在本页找出 2024 年吞吐量最高的 5 个港口。",
        (("Port", ""),),
        5,
        "highest",
        office=True,
        holdout=True,
        rank_column="2024 Throughput",
    ),
)

PUBLIC_BOUNDS = (
    Challenge(
        "geo_bound",
        "https://www.geonames.org/countries/",
        "在本页只看大洲为“EU”的记录，找出人口最多的 4 个国家。",
        (("Country", ""),),
        4,
        "highest",
        office=True,
        rank_column="Population",
        filters=(("Continent", "=", "EU"),),
    ),
    Challenge(
        "ice_bound",
        "https://www.scrapethissite.com/pages/forms/",
        'Only consider rows where year is "1990" and losses are below 35, show the 3 teams with the most wins.',
        (("Team Name", ""),),
        3,
        "highest",
        office=True,
        rank_column="Wins",
        filters=(
            ("Year", "=", "1990"),
            ("Losses", "<", "35"),
        ),
    ),
    Challenge(
        "islands_bound",
        "https://viewourplanet.com/islands",
        "只看大洲为“Oceania”的记录，找出面积最大的 3 个岛屿。",
        (("Island", ""),),
        3,
        "highest",
        office=True,
        rank_column="Area (km²)",
        filters=(("Continent", "=", "Oceania"),),
    ),
    Challenge(
        "building_bound",
        "https://1000003.com/rankings/tallest-buildings/",
        "只看国家为“China”的记录，找出高度最高的 3 座建筑。",
        (("Building", ""),),
        3,
        "highest",
        office=True,
        rank_column="Height (m)",
        filters=(("Country", "=", "China"),),
    ),
    Challenge(
        "volcano_bound",
        "https://volcano.oregonstate.edu/volcano_table",
        'For rows where country is "Japan", list the 3 volcanoes with the highest elevation.',
        (("Volcano Name", ""),),
        3,
        "highest",
        office=True,
        rank_column="Elevation (m)",
        filters=(("Country", "=", "Japan"),),
    ),
    Challenge(
        "capitals_bound",
        "https://countries.world/capitals/",
        "For rows where latitude is above 45, list the 4 capitals with the highest city population.",
        (("Capital", ""),),
        4,
        "highest",
        office=True,
        rank_column="City population",
        filters=(("Latitude", ">", "45"),),
    ),
    Challenge(
        "eruption_bound",
        "https://geogra.org/en/geography-games/the-world/earths-active-volcanoes/",
        "只看大洲为“South America”的记录，找出海拔最高的 3 座火山。",
        (("Volcano Name", ""),),
        3,
        "highest",
        office=True,
        rank_column="Elevation (m)",
        filters=(("Continent", "=", "South America"),),
    ),
)

PUBLIC_SHORTLIST = (
    Challenge(
        "outreach_choice",
        "https://www.geonames.org/countries/",
        "我想让宣传覆盖更多居民，帮我选 4 个国家，指标你来定。",
        (("Country", ""),),
        4,
        "highest",
        office=True,
        rank_column="Population",
        shortlist_purpose="我想让宣传覆盖更多居民",
    ),
    Challenge(
        "tour_choice",
        "https://viewourplanet.com/islands",
        "I want to minimize the land to survey. Shortlist 3 islands. You choose the metric.",
        (("Island", ""),),
        3,
        "lowest",
        office=True,
        rank_column="Area (km²)",
        shortlist_purpose="I want to minimize the land to survey",
    ),
    Challenge(
        "climb_choice",
        "https://datadriftcharts.com/tallest-mountains/",
        "想尽量降低登顶时的海拔，帮我选 4 座山峰，指标你来定。",
        (("Mountain", ""),),
        4,
        "lowest",
        office=True,
        rank_column="Height (m)",
        shortlist_purpose="想尽量降低登顶时的海拔",
    ),
    Challenge(
        "scorer_choice",
        "https://almanacstats.com/football/england/premier-league/top-scorers/2022-2023",
        "I want prolific scorers. Shortlist 4 players. You choose the metric.",
        (("Player", ""),),
        4,
        "highest",
        office=True,
        rank_column="Goals",
        shortlist_purpose="I want prolific scorers",
    ),
    Challenge(
        "stands_choice",
        "https://www.stadiumsofeurope.com/insights/biggest-stadiums/",
        "想让更多球迷同时入场，帮我选 3 座球场，指标你来定。",
        (("Stadium", ""),),
        3,
        "highest",
        office=True,
        rank_column="Capacity",
        shortlist_purpose="想让更多球迷同时入场",
    ),
    Challenge(
        "coast_choice",
        "https://theworldmaps.io/rankings/largest-lakes/",
        "I want to cover as little water surface as possible. Shortlist 3 lakes. You choose the metric.",
        (("Lake", ""),),
        3,
        "lowest",
        office=True,
        rank_column="Surface Area (km²)",
        shortlist_purpose="I want to cover as little water surface as possible",
    ),
    Challenge(
        "sun_choice",
        "https://sunshineatlas.com/studies/sunniest-cities-europe/",
        "希望全年有更充足的阳光，帮我选 4 座城市，指标你来定。",
        (("City", ""),),
        4,
        "highest",
        office=True,
        rank_column="Sun h/yr",
        shortlist_purpose="希望全年有更充足的阳光",
    ),
    Challenge(
        "ride_choice",
        "https://rollercoasters.aricaustermann.com/records/fastest",
        "I want to avoid going too fast. Shortlist 3 roller coasters. You choose the metric.",
        (("Roller Coaster", ""),),
        3,
        "lowest",
        office=True,
        rank_column="Speed",
        shortlist_purpose="I want to avoid going too fast",
    ),
    Challenge(
        "stands_choice_site",
        "https://www.stadiumsofeurope.com/insights/",
        "在站内，想让更多球迷同时入场，帮我选 3 座球场，指标你来定。",
        (("Stadium", "biggest-stadiums/"),),
        3,
        "highest",
        office=True,
        rank_column="Capacity",
        shortlist_purpose="想让更多球迷同时入场",
    ),
    Challenge(
        "coast_choice_site",
        "https://theworldmaps.io/rankings/",
        "Explore this site. I want to cover as little water surface as possible. Shortlist 3 lakes. You choose the metric.",
        (("Lake", "largest-lakes/"),),
        3,
        "lowest",
        office=True,
        rank_column="Surface Area (km²)",
        shortlist_purpose="I want to cover as little water surface as possible",
    ),
    Challenge(
        "ride_choice_site",
        "https://rollercoasters.aricaustermann.com/records/",
        "Explore this site. I want to avoid going too fast. Shortlist 3 roller coasters. You choose the metric.",
        (("Roller Coaster", "fastest"),),
        3,
        "lowest",
        office=True,
        rank_column="Speed",
        shortlist_purpose="I want to avoid going too fast",
    ),
    Challenge(
        "tour_choice_site",
        "https://viewourplanet.com/",
        "Explore this site. I want to minimize the land to survey. Shortlist 3 islands. You choose the metric.",
        (("Island", "islands"),),
        3,
        "lowest",
        office=True,
        rank_column="Area (km²)",
        shortlist_purpose="I want to minimize the land to survey",
    ),
)

# Fresh domains. No runtime rule, planner prompt or URL selector depends
# on this catalogue. Keep the original twelve as a separate repeat cohort.
PUBLIC_SHORTLIST_TRANSFER = (
    Challenge(
        "reading_choice",
        "https://editions.ink/longest-classic-books/",
        "I want to read fewer words. Shortlist 3 titles. You choose the metric.",
        (("Title", ""),),
        3,
        "lowest",
        office=True,
        rank_column="Words",
        shortlist_purpose="I want to read fewer words",
    ),
    Challenge(
        "carry_choice",
        "https://gamesdpi.com/best-mouse/",
        "想要拿起来更轻巧，帮我选 4 款鼠标，指标你来定。",
        (("Mouse Model", ""),),
        4,
        "lowest",
        office=True,
        rank_column="Weight (g)",
        shortlist_purpose="想要拿起来更轻巧",
    ),
    Challenge(
        "audience_choice",
        "https://officebroadway.com/theaters/",
        "I want to seat a larger audience. Shortlist 4 theaters. You choose the metric.",
        (("Theater", ""),),
        4,
        "highest",
        office=True,
        rank_column="Seats",
        shortlist_purpose="I want to seat a larger audience",
    ),
    Challenge(
        "land_choice",
        "https://rlist.io/posts/most-visited-us-national-parks",
        "希望保护更大面积的土地，帮我选 3 座公园，指标你来定。",
        (("Park", ""),),
        3,
        "highest",
        office=True,
        rank_column="Area (acres)",
        shortlist_purpose="希望保护更大面积的土地",
    ),
    Challenge(
        "tiers_choice",
        "https://culturetap.uk/theatres/",
        "I prefer fewer seating levels. Shortlist 3 theatres. You choose the metric.",
        (("Theatre", ""),),
        3,
        "lowest",
        office=True,
        rank_column="Levels",
        shortlist_purpose="I prefer fewer seating levels",
    ),
    Challenge(
        "globe_choice",
        "https://www.3dsolarsystem.net/planet-sizes-and-distances.html",
        "想挑直径更小的，帮我选 3 个行星，指标你来定。",
        (("Planet", ""),),
        3,
        "lowest",
        office=True,
        rank_column="Diameter (km)",
        shortlist_purpose="想挑直径更小的",
    ),
)
# A second, explicitly scoped question. It must never replace the
# unresolved unscoped task in the first-visit denominator.
PUBLIC_SECTION_RECOMMENDATIONS = (
    Challenge(
        "tiers_house_scope",
        "https://culturetap.uk/theatres/",
        'In the "Theatres in House count" section, I prefer fewer seating levels. Shortlist 3 theatres. You choose the metric.',
        (("Theatre", ""),),
        3,
        "lowest",
        office=True,
        section="Theatres in House count",
        rank_column="Levels",
        shortlist_purpose="I prefer fewer seating levels",
    ),
)
# Physical counts. Only the benchmark knows expected labels and columns.
PUBLIC_OBJECT_COUNTS = (
    Challenge(
        "aircraft_capacity",
        "https://skyenthusiast.com/aircraft/",
        "I prefer more passenger seats. Shortlist 3 aircraft. You choose the metric.",
        (("Aircraft", ""),),
        3,
        "highest",
        office=True,
        rank_column="Seats",
        shortlist_purpose="I prefer more passenger seats",
    ),
    Challenge(
        "room_inventory",
        "https://www.lasvegas360.com/2415/hotels/",
        "I prefer more guest rooms. Shortlist 3 hotels. You choose the metric.",
        (("Hotel", ""),),
        3,
        "highest",
        office=True,
        rank_column="Rooms",
        shortlist_purpose="I prefer more guest rooms",
    ),
    Challenge(
        "hall_capacity",
        "https://thrillzing.com/music-venues/biggest-live-music-venues/",
        "想让更多人同时入场，帮我选 3 个场馆，指标你来定。",
        (("Venue", ""),),
        3,
        "highest",
        office=True,
        rank_column="Max Capacity",
        shortlist_purpose="想让更多人同时入场",
    ),
    Challenge(
        "few_floors",
        "https://theclare.com/blog/tallest-buildings-chicago/",
        'In the "2000s" section, I prefer fewer floors. Shortlist 3 buildings. You choose the metric.',
        (("Building", ""),),
        3,
        "lowest",
        office=True,
        section="2000s",
        rank_column="Floors",
        shortlist_purpose="I prefer fewer floors",
    ),
    Challenge(
        "more_decks",
        "https://beyondcruise.com/guides/carnival-cruise-ships-size-age",
        'In the "Carnival Cruise Ships by Size (from largest to smallest)" section, I prefer more decks. Shortlist 3 ships. You choose the metric.',
        (("Ship Name", ""),),
        3,
        "highest",
        office=True,
        section="Carnival Cruise Ships by Size (from largest to smallest)",
        rank_column="Decks",
        shortlist_purpose="I prefer more decks",
    ),
    Challenge(
        "rail_platforms",
        "https://gbtrains.uk/stations/",
        "I want more platforms. Shortlist 3 stations. You choose the metric.",
        (("Station", ""),),
        3,
        "highest",
        office=True,
        rank_column="Platforms",
        shortlist_purpose="I want more platforms",
    ),
)
# Fixed after checking page availability, table headings and units.
# No record names, values, target ordering or paths go to the planner.
PUBLIC_TRAVEL_GOALS = (
    Challenge(
        "bridge_gap",
        "https://www.bridgereport.org/longest-span-bridges",
        'In the "Schedule of the ten" section, I want to span a wider gap. Shortlist 3 crossings. You choose the metric.',
        (("Crossing", ""),),
        3,
        "highest",
        office=True,
        section="Schedule of the ten",
        rank_column="Main span",
        shortlist_purpose="I want to span a wider gap",
    ),
    Challenge(
        "ski_trails",
        "https://www.valleyviewvt.com/largest-ski-resorts-vermont/",
        "想尽量多换几条雪道，帮我选 3 个滑雪场，指标你来定。",
        (("Resort", ""),),
        3,
        "highest",
        office=True,
        rank_column="Trails",
        shortlist_purpose="想尽量多换几条雪道",
    ),
    Challenge(
        "ski_networks",
        "https://fizel.com/resources/north-american-ski-resort-statistics-2026",
        "I want access to more resorts. Shortlist 3 ski networks. You choose the metric.",
        (("Network", ""),),
        3,
        "highest",
        office=True,
        rank_column="Resorts",
        shortlist_purpose="I want access to more resorts",
    ),
    Challenge(
        "inversion_count",
        "https://coasterindex.com/coastervault/rankings/most-inversions",
        "I prefer fewer upside down turns. Shortlist 3 coasters. You choose the metric.",
        (("Coaster", ""),),
        3,
        "lowest",
        office=True,
        rank_column="Inversions",
        shortlist_purpose="I prefer fewer upside down turns",
    ),
    Challenge(
        "staffed_vessels",
        "https://www.cruisemapper.com/wiki/761-cruise-ship-passenger-capacity-ratings",
        'In the "AIDA fleet" section, I prefer more crew members. Shortlist 3 vessels. You choose the metric.',
        (("Vessel Name", ""),),
        3,
        "highest",
        office=True,
        section="AIDA fleet",
        rank_column="Crew",
        shortlist_purpose="I prefer more crew members",
    ),
)


# Familiar sources, new combinations of user constraints and a delegated objective.
PUBLIC_FILTERED_RECOMMENDATIONS = (
    Challenge(
        "ski_filter_choice",
        "https://www.valleyviewvt.com/largest-ski-resorts-vermont/",
        "只考虑 Lifts 不高于 14，想尽量多换几条雪道，帮我选 3 个滑雪场，指标你来定。",
        (("Resort", ""),),
        3,
        "highest",
        office=True,
        rank_column="Trails",
        filters=(("Lifts", "<=", "14"),),
        shortlist_purpose="想尽量多换几条雪道",
    ),
    Challenge(
        "reach_filter_choice",
        "https://www.geonames.org/countries/",
        "只看大洲为“EU”的记录，我想让宣传覆盖更多居民，帮我选 4 个国家，指标你来定。",
        (("Country", ""),),
        4,
        "highest",
        office=True,
        rank_column="Population",
        filters=(("Continent", "=", "EU"),),
        shortlist_purpose="我想让宣传覆盖更多居民",
    ),
    Challenge(
        "ice_filter_choice",
        "https://www.scrapethissite.com/pages/forms/",
        'For rows where year is "1990" and losses are below 35, I prefer more victories. Shortlist 3 teams. You choose the metric.',
        (("Team Name", ""),),
        3,
        "highest",
        office=True,
        rank_column="Wins",
        filters=(("Year", "=", "1990"), ("Losses", "<", "35")),
        shortlist_purpose="I prefer more victories",
    ),
    Challenge(
        "peak_filter_choice",
        "https://volcano.oregonstate.edu/volcano_table",
        'For rows where country is "Japan", I want to reach a greater elevation. Shortlist 3 volcanoes. You choose the metric.',
        (("Volcano Name", ""),),
        3,
        "highest",
        office=True,
        rank_column="Elevation (m)",
        filters=(("Country", "=", "Japan"),),
        shortlist_purpose="I want to reach a greater elevation",
    ),
    Challenge(
        "peak_filter_transfer",
        "https://www.volcanoes.de/volcano-list/",
        'For rows where country is "Japan", I want to reach a greater elevation. Shortlist 3 volcanoes. You choose the metric.',
        (("Volcano Name", ""),),
        3,
        "highest",
        office=True,
        rank_column="Elevation (m)",
        filters=(("Country", "=", "Japan"),),
        shortlist_purpose="I want to reach a greater elevation",
    ),
)

# Fixed before any model attempt. Units and axes come from the source, not a planner response.
PUBLIC_MONTHLY_GOALS = (
    Challenge(
        "month_tokyo_days",
        "https://visittokyoguide.com/best-time-to-visit/",
        "想尽量少碰到雨天，帮我选 3 个月份，指标你来定。",
        (("Month", ""),),
        3,
        "lowest",
        office=True,
        rank_column="Rainy days",
        shortlist_purpose="想尽量少碰到雨天",
    ),
    Challenge(
        "month_paris_days",
        "https://traveloffsy.com/weather-paris-by-month",
        'In the "Paris weather by month" section, I prefer fewer rainy days. Shortlist 3 months. You choose the metric.',
        (("Month", ""),),
        3,
        "lowest",
        office=True,
        section="Paris weather by month",
        rank_column="Rainy days",
        shortlist_purpose="I prefer fewer rainy days",
    ),
    Challenge(
        "month_london_rain",
        "https://whereishot.info/weather/united-kingdom/london/",
        'In the "Monthly climate averages" section, I prefer lower rainfall amounts. Shortlist 3 months. You choose the metric.',
        (("Month", ""),),
        3,
        "lowest",
        office=True,
        section="Monthly climate averages",
        rank_column="Rain mm",
        shortlist_purpose="I prefer lower rainfall amounts",
    ),
    Challenge(
        "month_tokyo_rain",
        "https://www.travelers-guide.net/en/japan/weather/",
        'In the "Tokyo month by month" section, I want less rainfall. Shortlist 3 months. You choose the metric.',
        (("Month", ""),),
        3,
        "lowest",
        office=True,
        section="Tokyo month by month",
        rank_column="Rain",
        shortlist_purpose="I want less rainfall",
    ),
    Challenge(
        "month_lisbon_high",
        "https://visitlisbonguide.com/best-time-to-visit/",
        'For rows where "Rainy days" is at most 5, I prefer warmer daytime highs. Shortlist 3 months. You choose the metric.',
        (("Month", ""),),
        3,
        "highest",
        office=True,
        rank_column="Average high",
        filters=(("Rainy days", "<=", "5"),),
        shortlist_purpose="I prefer warmer daytime highs",
    ),
    Challenge(
        "month_tokyo_low",
        "https://matcha-jp.com/en/366",
        "I prefer higher nighttime lows. Shortlist 3 months. You choose the metric.",
        (("Month", ""),),
        3,
        "highest",
        office=True,
        rank_column="Average Low",
        shortlist_purpose="I prefer higher nighttime lows",
    ),
    Challenge(
        "month_daylight",
        "https://worldinlayers.com/places/france/paris",
        'In the "Month by month" section, I prefer longer daylight hours. Shortlist 3 months. You choose the metric.',
        (("Month", ""),),
        3,
        "highest",
        office=True,
        section="Month by month",
        rank_column="Length of day",
        shortlist_purpose="I prefer longer daylight hours",
    ),
)

# These public pages were selected from published headings before the
# first run. Two pairs hold the page fixed and vary only the user's goal.
PUBLIC_FIELD_GOALS = (
    Challenge(
        "field_tent_light",
        "https://www.adventurealan.com/best-backpacking-tent/",
        "I want to carry a lighter shelter. Shortlist 3 tents. You choose the metric.",
        (("Tents", ""),),
        3,
        "lowest",
        office=True,
        holdout=True,
        rank_column="Weight (oz)",
        shortlist_purpose="I want to carry a lighter shelter",
    ),
    Challenge(
        "field_tent_headroom",
        "https://www.adventurealan.com/best-backpacking-tent/",
        "I want more headroom when standing inside. Shortlist 3 tents. You choose the metric.",
        (("Tents", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Peak Height (in)",
        shortlist_purpose="I want more headroom when standing inside",
    ),
    Challenge(
        "field_station_charge",
        "https://findgeneratorsize.com/power-stations/",
        "I want to store more electrical energy. Shortlist 3 models. You choose the metric.",
        (("Model", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Capacity Wh",
        shortlist_purpose="I want to store more electrical energy",
    ),
    Challenge(
        "field_station_lift",
        "https://findgeneratorsize.com/power-stations/",
        "I want less weight to lift into my car. Shortlist 3 models. You choose the metric.",
        (("Model", ""),),
        3,
        "lowest",
        office=True,
        holdout=True,
        rank_column="Weight lb",
        shortlist_purpose="I want less weight to lift into my car",
    ),
    Challenge(
        "field_scope_size",
        "https://astronoo.com/en/telescopes-on-earth.html",
        "I want a wider primary mirror. Shortlist 3 telescopes. You choose the metric.",
        (("Name", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Diameter (m)",
        shortlist_purpose="I want a wider primary mirror",
    ),
    Challenge(
        "field_gallery_space",
        "https://www.worldatlas.com/articles/the-largest-art-museums-in-the-world.html",
        "I want more space for exhibits. Shortlist 3 museums. You choose the metric.",
        (("Name", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Gallery space in m2 (sq ft)",
        shortlist_purpose="I want more space for exhibits",
    ),
    Challenge(
        "transfer_gallery_space",
        "https://dhiefa.com/can-you-take-photos-in-the-prado-museum/",
        "I want more space for exhibits. Shortlist 3 museums. You choose the metric.",
        (("Name", ""),),
        3,
        "highest",
        office=True,
        holdout=False,
        rank_column="Gallery space in m2 (sq ft)",
        shortlist_purpose="I want more space for exhibits",
    ),
    Challenge(
        "field_tent_budget",
        "https://outdooreer.com/outdoor/tent/tent-room-per-pound/",
        "I prefer a lower purchase price. Shortlist 3 tents. You choose the metric.",
        (("Tent", ""),),
        3,
        "lowest",
        office=True,
        holdout=True,
        rank_column="List price",
        shortlist_purpose="I prefer a lower purchase price",
    ),
)

# The composer canonicalizes a spoken filter. Commit the exact approved
# wording separately. A missing, reordered or weakened clause fails preview.
_DRAFT_GOALS = {
    "reach_filter_choice": '只考虑"大洲" = "EU"，我想让宣传覆盖更多居民，帮我选 4 个国家，指标你来定。',
    "ice_filter_choice": 'For rows where "year" = "1990" and "losses" < 35, I prefer more victories. Shortlist 3 teams. You choose the metric.',
}
FILTER_DRAFTS = tuple(
    replace(c, key="draft_" + c.key, goal=_DRAFT_GOALS[c.key])
    for c in PUBLIC_FILTERED_RECOMMENDATIONS
    if c.key in _DRAFT_GOALS
)

# A repeated-card page, not a table. Reference fields are observed by a
# second context with a fixed, independent line-based reader. No traversal.
_FLEET_URL = "https://www.ferryscanner.com/en/ferry-vessels"
PUBLIC_CARD_GOALS = tuple(
    Challenge(
        "card_" + tag,
        _FLEET_URL,
        "Compare the cards shown on this page. "
        + restriction
        + purpose
        + ". Shortlist 3 ferry vessels. You choose the metric.",
        (("Ferry Vessels", ""),),
        3,
        order,
        office=True,
        rank_column=column,
        filters=(("YEAR BUILT", ">=", "2000"),) if restriction else (),
        shortlist_purpose=purpose,
    )
    for tag, purpose, column, order, restriction in (
        ("people", "I want to carry more passengers", "PASSENGER CAPACITY", "highest", ""),
        ("cars", "I want to fit more cars on board", "VEHICLE CAPACITY", "highest", ""),
        ("age", "I prefer newer vessels", "YEAR BUILT", "highest", ""),
        ("length", "I want a shorter hull", "LENGTH", "lowest", ""),
        (
            "recent_cars",
            "I want to fit more cars on board",
            "VEHICLE CAPACITY",
            "highest",
            "For rows where year built is at least 2000, ",
        ),
    )
) + tuple(
    Challenge(
        "card_" + tag,
        _FLEET_URL,
        f"只比较本页显示的卡片，{purpose}，帮我选 3 艘渡轮，指标你来定。",
        (("Ferry Vessels", ""),),
        3,
        "highest",
        office=True,
        rank_column=metric,
        shortlist_purpose=purpose,
    )
    for tag, purpose, metric in (
        ("zh_people", "我想搭载更多乘客", "PASSENGER CAPACITY"),
        ("zh_cars", "我想装下更多汽车", "VEHICLE CAPACITY"),
    )
)


def _without_layout(goal: str) -> str:
    return goal.removeprefix("只比较本页显示的卡片，").removeprefix(
        "Compare the cards shown on this page. "
    )


_PUBLIC_DETECTED = tuple(
    replace(c, key="auto_" + c.key, goal=_without_layout(c.goal))
    for c in PUBLIC_CARD_GOALS
    if c.key in ("card_age", "card_recent_cars", "card_zh_people", "card_zh_cars")
)
PUBLIC_CARD_GOALS += _PUBLIC_DETECTED

_YACHT_URL = "https://kekyachting.com/fleet.html"
_PUBLIC_YACHTS = tuple(
    Challenge(
        "yacht_" + key,
        _YACHT_URL,
        (
            goal + ". Shortlist 2 yachts. You choose the metric."
            if goal.isascii()
            else goal + "，帮我选 2 艘游艇，指标你来定。"
        ),
        (("YACHT", ""),),
        2,
        order,
        office=True,
        rank_column=field,
        shortlist_purpose=goal,
    )
    for key, goal, field, order in (
        ("host", "I want to host more guests", "GUESTS", "highest"),
        ("new", "I prefer newer yachts", "YEAR", "highest"),
        ("short", "I want a shorter hull", "LENGTH", "lowest"),
        ("zh_guests", "我想容纳更多客人", "GUESTS", "highest"),
        ("zh_new", "我偏好更新的游艇", "YEAR", "highest"),
    )
)


# Public comparison layouts. Only the independent grader knows which
# measurement and orientation the publisher used. No board names or values
# are supplied in the task or in the expected digest.
_BOARD_SPECS = "https://startingelectronics.org/arduino-platform/"
_OTHER_SPECS = "https://www.motorobit.com/arduino-uno-vs-nano-vs-mega-which-should-i-choose"
_BOAT_DATA = "https://www.thomassondesign.com/en/catalog/my-kayaks/kayak-data-table"
_TRANSFER_SPECS = "https://blog.banggood.com/dji-mini-3-vs-dji-mini-4-pro-71303.html"
_DISPLAY_SPECS = "https://unpacked.fyi/article/top-6-best-selling-smartphones-2024"
_STRAP_SPECS = "https://gadgetsandwearables.com/2020/01/13/amazfit-gts-vs-amazfit-bip-s/"
_BALANCE_SPECS = "https://gadgetsandwearables.com/2025/05/20/amazfit-balance-2-vs-1/"
_TRAIL_SPECS = "https://gadgetsandwearables.com/2025/07/01/amazfit-balance-2-vs-t-rex-3/"
_SPEC_GRIDS = {
    _BOARD_SPECS: (4, "feature"),
    _OTHER_SPECS: (3, "feature"),
    _TRANSFER_SPECS: (2, "feature"),
    _DISPLAY_SPECS: (6, "spec"),
    _STRAP_SPECS: (2, ""),
    _BALANCE_SPECS: (2, "feature"),
    _TRAIL_SPECS: (2, "feature"),
}
PUBLIC_EQUIPMENT = tuple(
    Challenge(
        key,
        link,
        goal + f". Shortlist {n} {item}. You choose the metric.",
        ((heading, ""),),
        n,
        "highest",
        office=True,
        holdout=True,
        rank_column=label,
        shortlist_purpose=goal,
    )
    for key, link, goal, n, item, heading, label in (
        (
            "spec_sensors",
            _BOARD_SPECS,
            "I want to connect more analog sensors",
            2,
            "models",
            "Model",
            "Analog Input Pins",
        ),
        (
            "spec_memory",
            _BOARD_SPECS,
            "I need more SRAM for variables",
            2,
            "models",
            "Model",
            "SRAM",
        ),
        (
            "spec_clock",
            _BOARD_SPECS,
            "I prefer a higher clock frequency",
            1,
            "models",
            "Model",
            "Clock Speed",
        ),
        (
            "spec_second_sensors",
            _OTHER_SPECS,
            "I want to connect more analog sensors",
            2,
            "models",
            "Model",
            "Analog Pins",
        ),
        (
            "spec_second_memory",
            _OTHER_SPECS,
            "I need more SRAM for variables",
            1,
            "models",
            "Model",
            "SRAM",
        ),
        ("gear_payload", _BOAT_DATA, "I want a higher load capacity", 2, "kayaks", "Name", "Load"),
    )
)
PUBLIC_EQUIPMENT += tuple(
    Challenge(
        key,
        _TRANSFER_SPECS,
        goal + ". Shortlist 1 model. You choose the metric.",
        (("Model", ""),),
        1,
        order,
        office=True,
        holdout=True,
        rank_column=label,
        shortlist_purpose=goal,
    )
    for key, goal, order, label in (
        ("spec_charge", "I want to spend less time charging", "lowest", "Charging Time"),
        ("spec_capacity", "I want higher battery capacity", "highest", "Battery"),
        ("spec_mass", "I prefer a lower takeoff weight", "lowest", "Takeoff Weight"),
    )
)
PUBLIC_EQUIPMENT += (
    Challenge(
        "spec_named",
        _BOARD_SPECS,
        "I want more flash memory for my program. Shortlist 2 Arduino boards. You choose the metric.",
        (("Model", ""),),
        2,
        "highest",
        office=True,
        holdout=True,
        rank_column="Flash Memory",
        shortlist_purpose="I want more flash memory for my program",
    ),
    Challenge(
        "spec_zh",
        _BOARD_SPECS,
        "我想为程序留出更多闪存，帮我选 2 个型号，指标你来定。",
        (("Model", ""),),
        2,
        "highest",
        office=True,
        holdout=True,
        rank_column="Flash Memory",
        shortlist_purpose="我想为程序留出更多闪存",
    ),
)


PUBLIC_EQUIPMENT += tuple(
    Challenge(
        key,
        _DISPLAY_SPECS,
        goal + f". Shortlist {n} models. You choose the metric.",
        (("Model", ""),),
        n,
        order,
        office=True,
        holdout=True,
        rank_column=label,
        shortlist_purpose=goal,
    )
    for key, goal, n, order, label in (
        ("spec_display_charge", "I want higher battery capacity", 2, "highest", "Battery Capacity"),
        ("spec_display_weight", "I prefer to carry less weight", 3, "lowest", "Weight"),
        (
            "spec_display_bright",
            "I want a brighter screen outdoors",
            3,
            "highest",
            "Peak Brightness",
        ),
        ("spec_display_scroll", "I want smoother scrolling", 4, "highest", "Refresh Rate"),
    )
)


PUBLIC_EQUIPMENT += tuple(
    Challenge(
        key,
        url,
        goal + ". Shortlist 1 model. You choose the metric.",
        (("Model", ""),),
        1,
        order,
        office=True,
        holdout=True,
        rank_column=label,
        shortlist_purpose=goal,
    )
    for key, url, goal, order, label in (
        (
            "watch_battery",
            _STRAP_SPECS,
            "I want higher battery capacity",
            "highest",
            "Battery capacity",
        ),
        ("watch_mass", _STRAP_SPECS, "I prefer less weight without the strap", "lowest", "Weight"),
        (
            "watch_balance_charge",
            _BALANCE_SPECS,
            "I would like a larger battery capacity",
            "highest",
            "Battery capacity",
        ),
        (
            "watch_balance_mass",
            _BALANCE_SPECS,
            "I prefer less weight without the strap",
            "lowest",
            "Weight (without strap)",
        ),
        (
            "watch_trail_battery",
            _TRAIL_SPECS,
            "I want higher battery capacity",
            "highest",
            "Battery capacity",
        ),
        (
            "watch_trail_weight",
            _TRAIL_SPECS,
            "I want lower weight without the strap",
            "lowest",
            "Weight (without strap)",
        ),
    )
)


PUBLIC_EQUIPMENT += (
    Challenge(
        "watch_zh",
        _BALANCE_SPECS,
        "我希望不含表带的重量更低，帮我选 1 款型号，指标你来定。",
        (("Model", ""),),
        1,
        "lowest",
        office=True,
        holdout=True,
        rank_column="Weight (without strap)",
        shortlist_purpose="我希望不含表带的重量更低",
    ),
)

_PORTABLE_POWER = "https://www.outagemath.com/power-stations/"
_PORTABLE_IMAGE = "https://us.xgimi.com/collections/portable-projector"
_BINOCULARS = "https://astrotelescopium.com/pages/binocular-comparison"
_ANGLE_LABEL = "Field of view (ft at 1,000 yd)"
_COMPACT_SECTION = "Compact binoculars"
_PORTABLE_ANSI = "https://verifiedproductdata.com/projector/ansi-lumens-under-500/"

# The display units belong to the independent grader, never to the prompt.
_PORTABLE_UNITS = {
    (_PORTABLE_POWER, "Capacity"): "Wh",
    (_PORTABLE_POWER, "Output"): "W",
    (_PORTABLE_POWER, "Weight"): "lb",
    (_PORTABLE_IMAGE, "Brightness"): "ISO Lumens",
    (_BINOCULARS, _ANGLE_LABEL): "ft",
    (_BINOCULARS, "Exit pupil"): "mm",
    (_PORTABLE_ANSI, "ANSI lumens"): "ANSI",
}


def _portable_value(raw: str, unit: str) -> Decimal:
    match = re.fullmatch(
        r"((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?) " + re.escape(unit), raw
    )
    if not match:
        raise ValueError("reference_portable_unit")
    return Decimal(match[1].replace(",", ""))


_PORTABLE_CASES = tuple(
    Challenge(
        key,
        link,
        (f'In the "{section}" section, ' if section else "")
        + goal
        + f". Shortlist 3 {items}. You choose the metric.",
        ((heading, ""),),
        3,
        order,
        section=section,
        office=True,
        holdout=True,
        rank_column=label,
        shortlist_purpose=goal,
    )
    for key, link, goal, items, heading, order, label, section in (
        (
            "pack_energy",
            _PORTABLE_POWER,
            "I want to store more energy",
            "models",
            "Model",
            "highest",
            "Capacity",
            "",
        ),
        (
            "pack_mass",
            _PORTABLE_POWER,
            "I want to carry less weight",
            "models",
            "Model",
            "lowest",
            "Weight",
            "",
        ),
        (
            "pack_output",
            _PORTABLE_POWER,
            "I want higher continuous power output",
            "models",
            "Model",
            "highest",
            "Output",
            "",
        ),
        (
            "image_light",
            _PORTABLE_IMAGE,
            "I want a brighter picture",
            "projectors",
            "Product Name",
            "highest",
            "Brightness",
            "",
        ),
        (
            "compact_width",
            _BINOCULARS,
            "I want a wider field of view",
            "models",
            "Model",
            "highest",
            _ANGLE_LABEL,
            _COMPACT_SECTION,
        ),
        (
            "compact_pupil",
            _BINOCULARS,
            "I prefer a larger exit pupil",
            "models",
            "Model",
            "highest",
            "Exit pupil",
            _COMPACT_SECTION,
        ),
    )
)
_PORTABLE_CASES += tuple(
    Challenge(
        key,
        _PORTABLE_ANSI,
        goal + ". Shortlist 4 projectors. You choose the metric.",
        (("Projector", ""),),
        4,
        order,
        office=True,
        holdout=True,
        rank_column=label,
        shortlist_purpose=goal,
    )
    for key, goal, order, label in (
        ("ansi_picture", "I want a brighter picture", "highest", "ANSI lumens"),
        ("ansi_cost", "I prefer a lower purchase price", "lowest", "Price"),
    )
)
PUBLIC_EQUIPMENT += _PORTABLE_CASES

_SERIES_PAGE = "https://www.ricoh-imaging.com.cn/china/products/binoculars/s-series/spec.html"
_SERIES_GOALS = (
    ("series_angle", "我希望实际视场更大", "实际视场", "°", 3, "highest"),
    ("series_pupil", "我希望出瞳直径更大", "出瞳直径", "mm", 3, "highest"),
    ("series_focus", "我希望最近对焦距离更短", "最近对焦距离", "m", 4, "lowest"),
    ("series_zoom", "我希望倍率更高", "倍率", "x", 3, "highest"),
    ("series_eye", "我希望眼点距更长", "眼点距", "mm", 3, "highest"),
)
_SERIES_TRANSFER = "https://www.ricoh-imaging.com.cn/china/products/binoculars/z-series/spec.html"
_SERIES_SHEETS = {_SERIES_PAGE: (3, 3, 3, 2), _SERIES_TRANSFER: (3, 3)}
_SERIES_NEW = (
    ("series_objective", "我希望物镜直径更大", "物镜直径", "mm", 2, "highest"),
    ("series_near", "我想看清更近的目标", "最近对焦距离", "m", 4, "lowest"),
    ("series_lower", "我偏好较低的倍率", "倍率", "x", 2, "lowest"),
    ("series_narrow", "我想让出瞳直径更小", "出瞳直径", "mm", 2, "lowest"),
    ("series_brightness", "希望相对亮度更高", "相对亮度", "", 2, "highest"),
)
PUBLIC_EQUIPMENT += tuple(
    Challenge(
        key,
        url,
        f"合并本页全部型号对照表，{goal}，帮我选 {limit} 款型号，指标你来定。",
        (("型号", ""),),
        limit,
        direction,
        office=True,
        holdout=True,
        rank_column=heading,
        shortlist_purpose=goal,
    )
    for url, suite in ((_SERIES_PAGE, _SERIES_GOALS), (_SERIES_TRANSFER, _SERIES_NEW))
    for key, goal, heading, _, limit, direction in suite
)

# New subjects with adjacent tables and repeated names. None of the
# reference columns or values are passed to the planner.
_PARK_LIST = "https://www.phototraces.com/b/list-of-national-parks-in-the-us-by-state/"
_PARK_AREA = "https://morethanjustparks.com/us-national-parks-by-size/"
_PARK_TEN = "https://geographypin.com/largest-national-parks-in-the-us/"
_PARK_STATE = "https://50statemaps.com/national-parks/"
_SPAN_PAGE = "https://www.atlasbig.com/infrastructure/longest-bridges-in-the-world"
_LANDMARK_TRIPS = (
    (
        "parks_quiet",
        _PARK_LIST,
        "I want to encounter fewer visitors",
        "Park Name",
        "Annual Visitors",
        "lowest",
        "",
    ),
    (
        "parks_historic",
        _PARK_LIST,
        "I prefer older parks",
        "Park Name",
        "Year Created",
        "lowest",
        "",
    ),
    (
        "parks_space",
        _PARK_LIST,
        "I want more land to explore",
        "Park Name",
        "Size (Acres)",
        "highest",
        "",
    ),
    (
        "parks_more",
        _PARK_AREA,
        "I want more land to explore",
        "National Park",
        "Park Acres",
        "highest",
        "",
    ),
    (
        "parks_gross",
        _PARK_TEN,
        "I want less land to survey",
        "National park",
        "Gross park acres",
        "lowest",
        "",
    ),
    (
        "parks_states",
        _PARK_STATE,
        "I want more land to explore",
        "National park",
        "Area (acres)",
        "highest",
        "",
    ),
    (
        "bridges_span",
        _SPAN_PAGE,
        "I want a longer main span",
        "Bridge",
        "Main span",
        "highest",
        "Longest Suspension Bridge Spans",
    ),
    (
        "bridges_modern",
        _SPAN_PAGE,
        "I prefer newer bridges",
        "Bridge",
        "Opened",
        "highest",
        "Longest Cable-Stayed Bridge Spans",
    ),
    (
        "bridges_early",
        _SPAN_PAGE,
        "I prefer older bridges",
        "Bridge",
        "Opened",
        "lowest",
        "Longest Arch Bridge Spans",
    ),
)

PUBLIC_LANDMARKS = tuple(
    Challenge(
        key,
        url,
        (f'In the "{section}" section, ' if section else "")
        + goal
        + (
            ". Shortlist 3 bridges. You choose the metric."
            if url == _SPAN_PAGE
            else ". Shortlist 3 parks. You choose the metric."
        ),
        ((entity, ""),),
        3,
        direction,
        office=True,
        holdout=True,
        rank_column=field,
        shortlist_purpose=goal,
        section=section,
    )
    for key, url, goal, entity, field, direction, section in _LANDMARK_TRIPS
)

# Separate sources for transfer. Freeze this set before any planner run.
# A reference page can still be unavailable. Count ungraded attempts
# explicitly and never substitute a different URL or column.
_LANDMARK_TRANSFER_TASKS = (
    (
        "parks_canada",
        "https://passportranker.org/national-parks/canada",
        "I prefer older parks",
        "parks",
        "Park",
        "Established",
        "lowest",
    ),
    (
        "parks_britain",
        "https://mapsgallery.com/en/uk-national-parks-map/",
        "I want less land to survey",
        "parks",
        "Park",
        "Area (km²)",
        "lowest",
    ),
    (
        "airports_people",
        "https://brieftravel.us/e/busiest-airports-in-the-world",
        "I hope to meet more passengers",
        "airports",
        "Airport",
        "Passengers",
        "highest",
    ),
    (
        "stadiums_old",
        "https://worldstadia.com/alphabetically",
        "I prefer older stadiums",
        "stadiums",
        "Stadium name",
        "Opened",
        "lowest",
    ),
    (
        "coasters_new",
        "https://achtbaan.com/blog/tallest-roller-coasters-in-the-world.html",
        "I prefer newer coasters",
        "coasters",
        "Coaster",
        "Opened",
        "highest",
    ),
    (
        "coasters_uk",
        "https://coastermap.com/guides/roller-coasters-in-united-kingdom/",
        "I prefer older coasters",
        "coasters",
        "Coaster",
        "Opened",
        "lowest",
    ),
    (
        "parks_province",
        "https://mountainjourney.com/map-list-of-national-parks-canada/",
        "I want newer parks",
        "parks",
        "Name",
        "Year Established",
        "highest",
    ),
)
PUBLIC_LANDMARK_TRANSFER = tuple(
    Challenge(
        key,
        url,
        goal + f". Shortlist 3 {subject}. You choose the metric.",
        ((name, ""),),
        3,
        order,
        office=True,
        holdout=True,
        rank_column=field,
        shortlist_purpose=goal,
    )
    for key, url, goal, subject, name, field, order in _LANDMARK_TRANSFER_TASKS
)
# These are opt-in follow-ups to the same two incomplete tables.
# Do not credit a known-year result for an unconstrained question.
PUBLIC_KNOWN_YEARS = tuple(
    replace(
        c,
        key=c.key + "_dated",
        goal=c.goal.replace(". Shortlist", " with known years. Shortlist"),
        shortlist_purpose=c.shortlist_purpose + " with known years",
    )
    for c in PUBLIC_LANDMARK_TRANSFER
    if c.key in ("parks_canada", "coasters_uk")
)
# New domains, including a multitable section and a Chinese request.
# These are separate from the development and transfer groups. A connection
# failure or unusable answer key must stay visible in the first-run score.
_FRESH_LANDMARK_TASKS = (
    (
        "college_state",
        "https://www.mentalfloss.com/culture/education/oldest-university-in-every-state",
        "I prefer older universities",
        "universities",
        "University",
        "Year Founded",
        "lowest",
        "",
    ),
    (
        "college_east",
        "https://briefcollege.com/e/oldest-universities-in-the-us",
        "I would like newer universities",
        "universities",
        "University",
        "Founded",
        "highest",
        "",
    ),
    (
        "park_world",
        "https://thebigreference.com/national-parks/top/area",
        "I want more land to survey",
        "parks",
        "Name",
        "Area",
        "highest",
        "",
    ),
    (
        "airport_crowds",
        "https://wais.world/267-2/",
        "I hope to meet fewer passengers",
        "airports",
        "Airport",
        "Passengers",
        "lowest",
        "",
    ),
    (
        "venue_size",
        "https://stadiumcapacities.com/lists/newest-nba-arenas/",
        "I want to seat a larger audience",
        "venues",
        "Venue",
        "Capacity",
        "highest",
        "",
    ),
    (
        "arena_current",
        "https://www.venuestats.com/nba/",
        "I prefer newer arenas",
        "arenas",
        "Arena",
        "Opened",
        "highest",
        "Current Arenas",
    ),
    (
        "bridges_cn",
        "https://jianzhubang.com/rank/suspension-bridge-span",
        "我想找主跨更长的桥",
        "桥梁",
        "桥梁名称",
        "主跨(米)",
        "highest",
        "",
    ),
)

# Distinct domains held out for one outdoor-planning run. A failure to
# access, select, or independently grade the page still counts as a miss.
_OUTDOOR_TASKS = (
    (
        "field_optics",
        "https://www.bestbinoculars.co.uk/collections/8x42-binoculars/",
        "I want less weight to carry",
        "models",
        "Model",
        "Weight",
        "lowest",
        "",
    ),
    (
        "field_climb",
        "https://www.rockymountainhikingtrails.com/hiking-rocky-mountain-national-park.htm",
        "I want less uphill climbing",
        "trails",
        "Trail Name",
        "Elevation Gain",
        "lowest",
        "",
    ),
    (
        "field_waterfalls",
        "https://www.trailsunblazed.com/tallest-waterfalls-in-the-us/",
        "I want a greater vertical drop",
        "waterfalls",
        "Waterfall Name",
        "Vertical Drop (ft)",
        "highest",
        "",
    ),
    (
        "field_backcountry",
        "https://www.nps.gov/sagu/planyourvisit/camping.htm",
        "I want to camp at lower elevations",
        "campgrounds",
        "Camp Site",
        "Campground Elevation",
        "lowest",
        "",
    ),
    (
        "field_peaks",
        "https://mapscaping.com/colorado-mountain-peaks-map/",
        "我想爬海拔更高的山",
        "山峰",
        "Peak",
        "Elevation (ft)",
        "highest",
        "",
    ),
    (
        "field_sites",
        "https://parkd.app/parks/glacier-national-park/camping",
        "I prefer campgrounds with more campsites",
        "campgrounds",
        "Campground",
        "Sites",
        "highest",
        "",
    ),
)

# Six domains selected before testing the public decision route. Keep
# the field labels, article section, names and order out of model prompts.
_SCOPE_TASKS = (
    (
        "audit_mean",
        "https://realsize.world/en/water/lakes",
        "I prefer lakes with greater mean depth",
        "lakes",
        "Lake",
        "Mean depth (m)",
        "highest",
        "",
    ),
    (
        "audit_volume",
        "https://visualstatbook.com/largest-lakes/",
        "我想找蓄水量更大的湖",
        "湖泊",
        "Lake",
        "Volume km³",
        "highest",
        "",
    ),
    (
        "audit_ground",
        "https://www.sportsadda.asia/cricket/features/biggest-cricket-stadium-in-the-world/",
        "I want to fit more spectators",
        "grounds",
        "Ground",
        "Capacity",
        "highest",
        "Biggest cricket stadiums in the world",
    ),
    (
        "audit_league",
        "https://www.footballbusinessnews.com/premier-league-stadiums-by-capacity-2026-27-all-20-ranked/",
        "我希望能容纳更多观众",
        "球场",
        "Stadium",
        "Capacity",
        "highest",
        "",
    ),
    (
        "audit_satellites",
        "https://simutory.com/zh/solar-system/planets/",
        "我对拥有更多卫星的行星感兴趣",
        "行星",
        "行星",
        "卫星数",
        "highest",
        "",
    ),
    (
        "audit_island",
        "https://geospinlab.com/blog/largest-islands-in-the-world/",
        "I want more land to explore",
        "islands",
        "Island",
        "Area (km²)",
        "highest",
        "",
    ),
)

# Frozen elapsed-time comparisons. None of the source headings or
# time parsing rules are supplied to the runtime planner.
_JOURNEY_TIME_TASKS = (
    (
        "time_shorthaul",
        "https://shortflights.co.uk/short-haul-flights-uk",
        "I want a shorter flight time",
        "destinations",
        "Destination",
        "Flight time (from London)",
        "lowest",
        "",
    ),
    (
        "time_cinema",
        "https://marvelwatchorder.com/legacy-films/",
        "I prefer films with longer running times",
        "films",
        "Film",
        "Runtime",
        "highest",
        "Other studio-era Marvel films",
    ),
    (
        "time_typical",
        "https://eurorailtimes.com/guides/european-train-journey-times",
        "I want a shorter typical journey time",
        "routes",
        "Route",
        "Typical",
        "lowest",
        "",
    ),
    (
        "time_london",
        "https://waymarktravel.co.uk/flight-times/",
        "I prefer a longer flight time from London",
        "destinations",
        "Destination",
        "Flight from London",
        "highest",
        "",
    ),
    (
        "time_fastest",
        "https://eurorailtimes.com/guides/european-train-journey-times",
        "I want the shortest possible journey on the fastest service",
        "routes",
        "Route",
        "Fastest",
        "lowest",
        "",
    ),
)


def _elapsed_reference(value: str) -> Decimal:
    """Independent reference for the compact h/m notation on these pages."""
    tokens = value.split()
    suffixes = "".join(piece[-1] for piece in tokens)
    if suffixes not in {"h", "hm", "m"}:
        raise ValueError("reference_duration_format")
    minutes = 0
    for piece in tokens:
        digits = piece[:-1]
        if not digits.isascii() or not digits.isdecimal() or len(digits) > 3:
            raise ValueError("reference_duration_value")
        amount = int(digits)
        if piece[-1] == "m" and suffixes == "hm" and amount >= 60:
            raise ValueError("reference_duration_minutes")
        minutes += amount * (60 if piece[-1] == "h" else 1)
    if not minutes:
        raise ValueError("reference_duration_zero")
    return Decimal(minutes)


# Transfer after the first time comparisons. Three movie tables share
# titles. Never carry a running total or a runtime between sources.
_ELAPSED_TRANSFER = (
    (
        "time_manchester",
        "https://www.endlesstravelplans.com/guides/strategic-planning/winter-sun-destinations-from-uk",
        "I want a shorter flight time from Manchester",
        "destinations",
        "Rank and destination (airport)",
        "Flight from Manchester",
        "lowest",
        "",
    ),
    (
        "time_watch",
        "https://cinvibe.com/harry-potter/watch-order/",
        "我喜欢片长更长的电影",
        "电影",
        "Film",
        "Runtime",
        "highest",
        "",
    ),
    (
        "time_screen",
        "https://www.godrics-hollow.net/how-to-plan-a-harry-potter-movie-marathon-weekend/",
        "I prefer films with a shorter running time",
        "films",
        "Film",
        "Runtime",
        "lowest",
        "",
    ),
    (
        "time_estimate",
        "https://www.goimdb.com/harry-potter-movies-in-order/",
        "我希望电影片长更短",
        "电影",
        "Film",
        "Runtime (approx.)",
        "lowest",
        "",
    ),
)
_ELAPSED_CASES = frozenset(row[0] for row in _JOURNEY_TIME_TASKS + _ELAPSED_TRANSFER)


# Predeclared keys for calculated columns. The runtime has no access
# to these sources, table labels, answers or reference calculation.
_RATIO_TASKS = (
    (
        "counter_wins",
        "https://www.futbolupdate.com/national-teams-with-most-fifa-world-cup-matches-played/",
        "I want more wins for the same number of matches played",
        "nations",
        "Nation",
        "Wins/Matches played",
        "highest",
        "",
    ),
    (
        "counter_losses",
        "https://www.futbolupdate.com/national-teams-with-most-fifa-world-cup-matches-played/",
        "I want fewer losses for the same number of matches played",
        "nations",
        "Nation",
        "Losses/Matches played",
        "lowest",
        "",
    ),
    (
        "ratio_area",
        "https://www.mapofeu.com/country/",
        "我想在相同面积覆盖更多居民",
        "国家",
        "Country",
        "People/km²",
        "highest",
        "",
    ),
    (
        "ratio_goals",
        "https://www.mlssoccer.com/competitions/fifa-world-cup/news/world-cup-golden-boot-tracker-who-is-the-top-goalscorer-in-qatar",
        "I want more goals for the same number of games",
        "players",
        "Player",
        "Goals/game",
        "highest",
        "",
    ),
    (
        "ratio_station",
        "https://wattbalcon.fr/uk/portable-power-station/best-portable-power-station/",
        "I want to store more energy for the same weight",
        "stations",
        "Station",
        "Wh/kg",
        "highest",
        "Top pick",
    ),
    (
        "ratio_assists",
        "https://www.mlssoccer.com/competitions/fifa-world-cup/news/world-cup-golden-boot-tracker-who-is-the-top-goalscorer-in-qatar",
        "I want more assists for the same number of games",
        "players",
        "Player",
        "Assists/game",
        "highest",
        "",
    ),
    (
        "ratio_weight",
        "https://www.outagemath.com/power-stations/",
        "I want more stored energy at the same weight",
        "models",
        "Model",
        "Wh/kg",
        "highest",
        "",
    ),
    (
        "ratio_players",
        "https://www.olympics.com/ioc/news/most-goals-international-football-list-men-women",
        "I want more goals in the same number of matches",
        "players",
        "Player",
        "Goals/game",
        "highest",
        "Top international goal scorers in women’s football",
    ),
)
# A site-level goal. Only the entry and intent go to the actor. The
# exact landing and both input labels are fixed independently for grading.
_COMPLETE_PAIRS = frozenset({"complete_codes", "complete_list"})
_ROUTE_RATES = (
    (
        "path_geography",
        "https://www.sport-histoire.fr/en/",
        "Geography/Countries_of_the_world.php",
        "I want to reach more residents in the same area",
        "countries",
        "Country",
        "People/km²",
        "Population",
        "Area (km²)",
    ),
    (
        "path_reference",
        "https://geographyworlds.com/resources",
        "/countries",
        "我想在相同面积覆盖更多居民",
        "国家",
        "Country",
        "People/km²",
        "Population",
        "Area (km²)",
    ),
    (
        "path_codes",
        "https://data.cuelark.com/",
        "countries",
        "I want to reach more residents in the same area",
        "countries",
        "Country",
        "People/km²",
        "Population",
        "Area (km²)",
    ),
    (
        "path_list",
        "https://countryatrandom.com/",
        "country-list",
        "我想在相同面积覆盖更多居民",
        "国家",
        "Name",
        "People/km²",
        "Population",
        "Area (km²)",
    ),
    (
        "path_weight",
        "https://www.outagemath.com/",
        "power-stations/",
        "I want more stored energy at the same weight",
        "models",
        "Model",
        "Wh/kg",
        "Capacity",
        "Weight",
    ),
    (
        "complete_codes",
        "https://data.cuelark.com/",
        "countries",
        "Use only complete pairs with positive denominators. I want to reach more residents in the same area",
        "countries",
        "Country",
        "People/km²",
        "Population",
        "Area (km²)",
    ),
    (
        "complete_list",
        "https://countryatrandom.com/",
        "country-list",
        "只比较数据齐全且分母为正的行，我想在相同面积覆盖更多居民",
        "国家",
        "Name",
        "People/km²",
        "Population",
        "Area (km²)",
    ),
)
_RATIO_INPUTS = {
    **{entry[0]: (entry[-2], entry[-1]) for entry in _ROUTE_RATES},
    "counter_wins": ("Wins", "Matches Played"),
    "counter_losses": ("Losses", "Matches Played"),
    "ratio_area": ("Population", "Area (km²)"),
    "ratio_goals": ("Goals", "Matches"),
    "ratio_station": ("Capacity", "Weight"),
    "ratio_assists": ("Assists", "Matches"),
    "ratio_weight": ("Capacity", "Weight"),
    "ratio_players": ("Goals", "Appearances"),
}


def _ratio_reference(
    headings: list[str], data: list[list[str]], case: Challenge
) -> list[tuple[str, str, str]]:
    """Independent Decimal oracle. Append the result only after checking the raw pair."""
    from decimal import ROUND_HALF_UP, localcontext

    keys = [_header(c) for c in headings]
    lhs, rhs = (_header(s) for s in _RATIO_INPUTS[case.key])
    who = _header(case.pages[0][0])
    if (
        any(keys.count(h) != 1 for h in (who, lhs, rhs))
        or _header(case.rank_column) in keys
        or len(data) < case.limit
    ):
        raise ValueError("reference_ratio_labels")
    ranks: list[tuple[Decimal, str]] = []
    names: set[str] = set()
    with localcontext() as ctx:
        ctx.prec = 60
        for row in data:
            cells = [_clean(c) for c in row]
            source = dict(zip(keys, cells, strict=True))
            identity = source[who].casefold()
            if not identity or identity in names:
                raise ValueError("reference_ratio_entity")
            names.add(identity)
            x, y = source[lhs], source[rhs]
            if case.key in {"ratio_station", "ratio_weight", "path_weight"}:
                pounds = case.key in {"ratio_weight", "path_weight"}
                total = _portable_value(x, "Wh")
                scale = _portable_value(y, "lb" if pounds else "kg")
                if pounds:
                    scale = scale * 45359237 / 100000000
            else:
                digits = r"(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,3}(?: [0-9]{3})+)"
                complete_only = case.key in _COMPLETE_PAIRS
                denominator = (r"-?" if complete_only else "") + digits + r"(?:\.[0-9]+)?"
                absent = (
                    {"", "—", "–", "n/a", "not published", "未公布", "未公开"}
                    if complete_only
                    else set()
                )
                if (x.casefold() not in absent and not re.fullmatch(digits, x)) or (
                    y.casefold() not in absent and not re.fullmatch(denominator, y)
                ):
                    raise ValueError("reference_ratio_not_numeric")
                if x.casefold() in absent or y.casefold() in absent:
                    continue
                total = Decimal(x.replace(",", "").replace(" ", ""))
                scale = Decimal(y.replace(",", "").replace(" ", ""))
            if scale <= 0 and case.key in _COMPLETE_PAIRS:
                continue
            if scale <= 0:
                raise ValueError("reference_no_denominator")
            value = total / scale
            places = min(-6, value.adjusted()) if value else -6
            number = value.quantize(Decimal(1).scaleb(places), rounding=ROUND_HALF_UP)
            display = format(number, "f").rstrip("0").rstrip(".")
            fields = list(zip(headings, cells, strict=True))
            fields.append((case.rank_column, display))
            ranks.append((value, _digest(fields)))
    if len(ranks) < case.limit:
        raise ValueError("reference_too_few_pairs")
    ranks.sort(key=lambda r: r[0], reverse=case.order == "highest")
    return [(evidence, "", "") for _, evidence in ranks[: case.limit]]


_CLASSIFIER = {"行星": "颗", "电影": "部", "国家": "个"}


PUBLIC_LANDMARK_FRESH = tuple(
    Challenge(
        key,
        url,
        (f'In the "{section}" section, ' if section else "")
        + goal
        + (
            f". Shortlist 3 {subject}. You choose the metric."
            if subject.isascii()
            else f"，帮我选 3 {_CLASSIFIER.get(subject, '座')}{subject}，指标你来定。"
        ),
        ((name, ""),),
        3,
        order,
        office=True,
        holdout=True,
        rank_column=field,
        shortlist_purpose=goal,
        section=section,
    )
    for key, url, goal, subject, name, field, order, section in _FRESH_LANDMARK_TASKS
    + _OUTDOOR_TASKS
    + _SCOPE_TASKS
    + _JOURNEY_TIME_TASKS
    + _ELAPSED_TRANSFER
    + _RATIO_TASKS
)
PUBLIC_LANDMARKS += PUBLIC_LANDMARK_TRANSFER + PUBLIC_KNOWN_YEARS + PUBLIC_LANDMARK_FRESH
_ROUTED_PUBLIC = tuple(
    Challenge(
        key,
        start,
        (
            f"Explore this site. {goal}. Shortlist 3 {subject}. You choose the metric."
            if subject.isascii()
            else f"在站内，{goal}，帮我选 3 个{subject}，指标你来定。"
        ),
        ((name, path),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column=field,
        shortlist_purpose=goal,
    )
    for key, start, path, goal, subject, name, field, _, _ in _ROUTE_RATES
)
PUBLIC_LANDMARKS += _ROUTED_PUBLIC

# Known, repeatable regression. The public site was examined during
# development. Reverse the preference and language on the same HTML.
_MEASUREMENT_PAGE = "https://elevationfacts.com/great-lakes-depth/"
PUBLIC_MEASUREMENTS = (
    Challenge(
        "matrix_depth",
        _MEASUREMENT_PAGE,
        "I prefer lakes with greater mean depth. Shortlist 3 lakes. You choose the metric.",
        (("Lake", ""),),
        3,
        "highest",
        office=True,
        rank_column="Average depth (m)",
        shortlist_purpose="I prefer lakes with greater mean depth",
    ),
    Challenge(
        "matrix_shallow",
        _MEASUREMENT_PAGE,
        "我想找平均水深更浅的湖，帮我选 3 座湖泊，指标你来定。",
        (("Lake", ""),),
        3,
        "lowest",
        office=True,
        rank_column="Average depth (m)",
        shortlist_purpose="我想找平均水深更浅的湖",
    ),
    Challenge(
        "matrix_volume",
        _MEASUREMENT_PAGE,
        "我想找蓄水量更大的湖，帮我选 3 座湖泊，指标你来定。",
        (("Lake", ""),),
        3,
        "highest",
        office=True,
        rank_column="Volume (cu mi)",
        shortlist_purpose="我想找蓄水量更大的湖",
    ),
)
PUBLIC_LANDMARKS += PUBLIC_MEASUREMENTS

PUBLIC_RECOMMENDATIONS = (
    PUBLIC_SHORTLIST
    + PUBLIC_SHORTLIST_TRANSFER
    + PUBLIC_SECTION_RECOMMENDATIONS
    + PUBLIC_OBJECT_COUNTS
    + PUBLIC_TRAVEL_GOALS
    + PUBLIC_FILTERED_RECOMMENDATIONS
    + FILTER_DRAFTS
    + PUBLIC_MONTHLY_GOALS
    + PUBLIC_FIELD_GOALS
    + PUBLIC_LANDMARKS
    + PUBLIC_CARD_GOALS
    + _PUBLIC_YACHTS
    + PUBLIC_EQUIPMENT
)

_EQUIPMENT_KEYS = frozenset(item.key for item in PUBLIC_EQUIPMENT)

# Same accessible tasks phrased directly in the chat box. They do not
# request a preview, name a measure or authorize creation of any file.
_CONVERSATIONAL_GOALS = {
    **{
        key: f"合并本页全部型号对照表，{goal}，你推荐哪 {limit} 款型号？"
        for key, goal, _, _, limit, _ in _SERIES_NEW + _SERIES_GOALS
    },
    "watch_mass": "I prefer less weight without the strap. Can you recommend 1 model?",
    "watch_zh": "我希望不含表带的重量更低，你推荐哪 1 款型号？",
    "watch_battery": "I want higher battery capacity. Can you suggest 1 model?",
    "spec_zh": "我想为程序留出更多闪存，你推荐哪 2 个型号？",
    "spec_sensors": "I want to connect more analog sensors. Can you recommend 2 Arduino boards?",
    "spec_display_bright": "I want a brighter screen outdoors. Can you suggest 3 smartphones?",
    "spec_display_scroll": "I want smoother scrolling. Can you suggest 4 smartphones?",
    "outreach_choice": "我想让宣传覆盖更多居民，你推荐哪 4 个国家？",
    "yacht_host": "I want to host more guests. Can you suggest 2 yachts?",
    "yacht_new": "I prefer newer yachts. Please recommend 2 yachts.",
    "yacht_short": "I want a shorter hull. Please suggest 2 yachts.",
    "yacht_zh_guests": "我想容纳更多客人，你推荐哪 2 艘游艇？",
    "yacht_zh_new": "我偏好更新的游艇，你推荐哪 2 艘游艇？",
    "card_people": "Compare the cards shown on this page. I want to carry more passengers. Can you suggest 3 ferry vessels?",
    "card_zh_people": "只比较本页显示的卡片，我想搭载更多乘客，你推荐哪 3 艘渡轮？",
    "card_zh_cars": "只比较本页显示的卡片，我想装下更多汽车，你推荐哪 3 艘渡轮？",
    "card_recent_cars": "Compare the cards shown on this page. For rows where year built is at least 2000, I want to fit more cars on board. Please recommend 3 ferry vessels.",
    "ski_filter_choice": "只考虑 Lifts 不高于 14，想尽量多换几条雪道，你推荐哪 3 个滑雪场？",
    "reach_filter_choice": "只看大洲为“EU”的记录，我想让宣传覆盖更多居民，你推荐哪 4 个国家？",
    "ice_filter_choice": 'For rows where year is "1990" and losses are below 35, I prefer more victories. Please recommend 3 teams.',
    "peak_filter_choice": 'For rows where country is "Japan", I want to reach a greater elevation. Can you suggest 3 volcanoes?',
    "peak_filter_transfer": 'For rows where country is "Japan", I want to reach a greater elevation. Can you suggest 3 volcanoes?',
    "tour_choice": "I want to minimize the land to survey. Please recommend 3 islands.",
    "climb_choice": "想尽量降低登顶时的海拔，你推荐哪 4 座山峰？",
    "coast_choice": "I want to cover as little water surface as possible. Please suggest 3 lakes.",
    "ride_choice": "I want to avoid going too fast. Can you suggest 3 roller coasters?",
    "coast_choice_site": "Explore this site. I want to cover as little water surface as possible. Please suggest 3 lakes.",
    "ride_choice_site": "Explore this site. I want to avoid going too fast. Can you suggest 3 roller coasters?",
    "tour_choice_site": "Explore this site. I want to minimize the land to survey. Please recommend 3 islands.",
}
_CONVERSATIONAL_GOALS.update(
    {
        c.key: _without_layout(_CONVERSATIONAL_GOALS[c.key.removeprefix("auto_")])
        for c in _PUBLIC_DETECTED
        if c.key.removeprefix("auto_") in _CONVERSATIONAL_GOALS
    }
)

PUBLIC_CONVERSATIONAL = tuple(
    replace(c, key="chat_" + c.key, goal=_CONVERSATIONAL_GOALS[c.key], office=False)
    for c in PUBLIC_SHORTLIST
    + PUBLIC_FILTERED_RECOMMENDATIONS
    + PUBLIC_CARD_GOALS
    + _PUBLIC_YACHTS
    + PUBLIC_EQUIPMENT
    if c.key in _CONVERSATIONAL_GOALS
)


# Direct chat requests. The first two intentionally reuse a page while
# changing the decision. These headings and URL suffixes are grader-only.
PUBLIC_PICKS = (
    Challenge(
        "pick_packs",
        "https://farlite.fi/en/backpack-comparison/",
        "请帮我挑三款背着更轻便的背包。",
        (("Backpack", ""),),
        3,
        "lowest",
        rank_column="Weight g",
        shortlist_purpose="背着更轻便",
    ),
    Challenge(
        "pick_space",
        "https://farlite.fi/en/backpack-comparison/",
        "I want more space for my gear. Please pick three backpacks.",
        (("Backpack", ""),),
        3,
        "highest",
        rank_column="Volume L",
        shortlist_purpose="I want more space for my gear",
    ),
    Challenge(
        "pick_lenses",
        "https://lens.luminoid.dev/",
        "I want to carry less weight. Pick three lenses.",
        (("Lens", ""),),
        3,
        "lowest",
        rank_column="Weight",
        shortlist_purpose="I want to carry less weight",
    ),
    Challenge(
        "pick_books",
        "https://www.ala.org/tools/libfactsheets/alalibraryfactsheet22",
        "Shortlist three libraries with larger book collections.",
        (("Library Name", ""),),
        3,
        "highest",
        rank_column="Volumes Held",
        shortlist_purpose="larger book collections",
    ),
    Challenge(
        "pick_arenas",
        "https://www.sportslook.net/biggest-arenas-in-the-world/",
        "I prefer more recently opened facilities. Please pick three arenas.",
        (("Arena", ""),),
        3,
        "highest",
        rank_column="Opened",
        shortlist_purpose="I prefer more recently opened facilities",
    ),
    Challenge(
        "pick_tents",
        "https://www.campgearcompare.com/",
        "From this site, pick three tents with less weight to carry.",
        (("Model", "tent.html"),),
        3,
        "lowest",
        rank_column="Weight",
        shortlist_purpose="less weight to carry",
    ),
    Challenge(
        "pick_phones",
        "https://mobile.qudong.com/index.php/rank/phone-weight",
        "希望握在手里更轻，请帮我选三款手机。",
        (("品牌 / 型号", ""),),
        3,
        "lowest",
        rank_column="分数 / 数值",
        shortlist_purpose="希望握在手里更轻",
    ),
)
_PREFIX_LIMITS = (
    Challenge(
        "pick_space_floor",
        "https://farlite.fi/en/backpack-comparison/",
        "只看容积至少 40 升，帮我挑三款背着更轻便的背包。",
        (("Backpack", ""),),
        3,
        "lowest",
        rank_column="Weight g",
        shortlist_purpose="背着更轻便",
        filters=(("Volume L", ">=", "40 升"),),
    ),
    Challenge(
        "pick_weight_cap",
        "https://farlite.fi/en/backpack-comparison/",
        "For rows where weight is at most 0.76 kg, I want more space for my gear. Please pick three backpacks.",
        (("Backpack", ""),),
        3,
        "highest",
        rank_column="Volume L",
        shortlist_purpose="I want more space for my gear",
        filters=(("Weight g", "<=", "0.76 kg"),),
    ),
    Challenge(
        "pick_weight_below",
        "https://farlite.fi/en/backpack-comparison/",
        "For rows where weight is below 0.76 kg, I want more space for my gear. Please pick three backpacks.",
        (("Backpack", ""),),
        3,
        "highest",
        rank_column="Volume L",
        shortlist_purpose="I want more space for my gear",
        filters=(("Weight g", "<", "0.76 kg"),),
    ),
)
# Change only wording and the position of the restriction. The independent
# comparison and expected source rows stay the same as for the prefix form.
PUBLIC_MEASURED_PICKS = _PREFIX_LIMITS + (
    replace(
        _PREFIX_LIMITS[0],
        key="pick_leading",
        goal="在容量至少 40 升的背包里，帮我挑三款背着更轻的。",
        shortlist_purpose="背着更轻",
    ),
    replace(
        _PREFIX_LIMITS[0], key="pick_infix", goal="帮我挑三款容量至少 40 升、背着更轻便的背包。"
    ),
    replace(
        _PREFIX_LIMITS[1],
        key="pick_among",
        goal="Among backpacks with weight at most 0.76 kg, pick three with more space for my gear.",
        shortlist_purpose="more space for my gear",
    ),
    replace(
        _PREFIX_LIMITS[2],
        key="pick_trailing",
        goal="I want more space for my gear. Please pick three backpacks, weight below 0.76 kg.",
    ),
)
# Only the user request and starting URL go to the worker. Fix the
# destination here, independently of its route and the rows it returns.
PUBLIC_DIRECTORY_LIMITS: tuple[Challenge, ...] = (
    Challenge(
        "reach_directory",
        "https://www.geonames.org/",
        "在站内，只看大洲为“EU”的记录，我想让宣传覆盖更多居民，你推荐哪 4 个国家？",
        (("Country", "countries"),),
        4,
        "highest",
        rank_column="Population",
        filters=(("Continent", "=", "EU"),),
        shortlist_purpose="我想让宣传覆盖更多居民",
    ),
    Challenge(
        "ice_directory",
        "https://www.scrapethissite.com/pages/",
        'Explore this site. For rows where year is "1990" and losses are below 35, I prefer more victories. Please pick three teams.',
        (("Team Name", "forms/"),),
        3,
        "highest",
        rank_column="Wins",
        filters=(("Year", "=", "1990"), ("Losses", "<", "35")),
        shortlist_purpose="I prefer more victories",
    ),
    Challenge(
        "stands_directory",
        "https://www.stadiumsofeurope.com/insights/",
        'From this site, for rows where country is "England", I want to seat a larger audience. Please pick three stadiums.',
        (("Stadium", "biggest-stadiums/"),),
        3,
        "highest",
        rank_column="Capacity",
        filters=(("Country", "=", "England"),),
        shortlist_purpose="I want to seat a larger audience",
    ),
    Challenge(
        "scope_directory",
        "https://telescopesetup.com/",
        'Explore this site. For rows where type is "Schmidt-Cassegrain", I want to carry less weight. Pick three telescopes.',
        (("Telescope", "telescopes/"),),
        3,
        "lowest",
        holdout=True,
        rank_column="Weight",
        filters=(("Type", "=", "Schmidt-Cassegrain"),),
        shortlist_purpose="I want to carry less weight",
    ),
    Challenge(
        "tripod_directory",
        "https://wohlberg.net/public/photo/",
        'From this site, for rows where material is "carbon fibre", I want less weight to carry. Please pick three tripods.',
        (("Model", "tripods.html"),),
        3,
        "lowest",
        holdout=True,
        rank_column="Weight(kg)",
        filters=(("Leg · Material", "=", "carbon fibre"),),
        shortlist_purpose="I want less weight to carry",
    ),
)
# Preserve the page and every restriction. Change either language or
# the intended use. These are repeat observations, not new sites.
_SCOPE_SAMPLE = next(c for c in PUBLIC_DIRECTORY_LIMITS if c.key == "scope_directory")
PUBLIC_DIRECTORY_LIMITS += (
    replace(
        _SCOPE_SAMPLE,
        key="scope_carry_zh",
        holdout=False,
        goal="在站内，只看类型为“Schmidt-Cassegrain”的记录，我希望携带时更轻，你推荐哪 3 款望远镜？",
        shortlist_purpose="我希望携带时更轻",
    ),
    replace(
        _SCOPE_SAMPLE,
        key="scope_light",
        holdout=False,
        goal='Explore this site. For rows where type is "Schmidt-Cassegrain", I want to gather more light. Pick three telescopes.',
        shortlist_purpose="I want to gather more light",
        rank_column="Aperture",
        order="highest",
    ),
)
_ICE_PREFIX = Challenge(
    "seasons_prefix",
    "https://www.scrapethissite.com/pages/",
    'Explore this site. Compare the first 3 pages. For rows where year is "1992" and losses are below 35, I prefer more victories. Please pick three teams.',
    (("Team Name", "forms/"),),
    3,
    "highest",
    page_count=3,
    rank_column="Wins",
    filters=(("Year", "=", "1992"), ("Losses", "<", "35")),
    shortlist_purpose="I prefer more victories",
)
PUBLIC_DIRECTORY_LIMITS += (
    _ICE_PREFIX,
    replace(
        _ICE_PREFIX,
        key="seasons_prefix_zh",
        goal="在站内，比较前 3 页，只看年份为“1992”且负场少于 35 的记录，我更看重赢球次数，你推荐哪 3 支球队？",
        shortlist_purpose="我更看重赢球次数",
    ),
)

PUBLIC_PRODUCT_GOALS = (
    Challenge(
        "palm_fit",
        "https://palmate.kirby-fivesenses.com/en/mice",
        'For rows where connection is "Wireless", I prefer a shorter body. Please pick three mice.',
        (("Mouse", ""),),
        3,
        "lowest",
        rank_column="Length (mm)",
        filters=(("Connection", "=", "Wireless"),),
        shortlist_purpose="I prefer a shorter body",
    ),
    Challenge(
        "small_fit",
        "https://smallhandmouse.com/mouse-size-database/",
        "只看长度不超过 120 毫米，我希望携带时更轻，你推荐哪 3 款鼠标？",
        (("Model", ""),),
        3,
        "lowest",
        rank_column="Weight (g)",
        filters=(("Length (mm)", "<=", "120 毫米"),),
        shortlist_purpose="我希望携带时更轻",
    ),
    Challenge(
        "grip_fit",
        "https://www.mouse-pro.com/mouse-shape-and-size-comparision-tool/",
        'For rows where interface is "Wired", I prefer a narrower body. Pick three mice.',
        (("Product Name", ""),),
        3,
        "lowest",
        rank_column="Width (mm)",
        filters=(("Interface", "=", "Wired"),),
        shortlist_purpose="I prefer a narrower body",
        original_table=True,
    ),
    Challenge(
        "camera_fit",
        "https://slopsheets.com/sheets/compact-cameras",
        "I want to carry less weight. Please pick three cameras.",
        (("Model", ""),),
        3,
        "lowest",
        rank_column="Weight (g)",
        shortlist_purpose="I want to carry less weight",
    ),
    Challenge(
        "stove_fit",
        "https://www.baseweightdb.com/en/gear/stove_cook_system/",
        'For rows where brand is "MSR", I want to carry less weight. Pick three products.',
        (("Product", ""),),
        3,
        "lowest",
        rank_column="Weight (manufacturer)",
        filters=(("Brand", "=", "MSR"),),
        shortlist_purpose="I want to carry less weight",
    ),
    Challenge(
        "pole_fit",
        "https://www.irunfar.com/best-trekking-poles",
        "I want to carry less weight. Please pick three poles.",
        (("POLES", ""),),
        3,
        "lowest",
        rank_column="WEIGHT* (grams)",
        shortlist_purpose="I want to carry less weight",
    ),
)

PUBLIC_CHAT_CASES = (
    PUBLIC_CONVERSATIONAL
    + PUBLIC_PICKS
    + PUBLIC_MEASURED_PICKS
    + PUBLIC_DIRECTORY_LIMITS
    + PUBLIC_PRODUCT_GOALS
)


def _pick_measure(key: str, raw: str) -> Decimal:
    # One declared unit per source. Do not import any runtime ranking
    # parser, coerce a range to one endpoint, or accept a partial match.
    patterns = {
        "pick_lenses": r"(\d+(?:\.\d+)?) g",
        "pick_tents": r"~?(\d+(?:\.\d+)?) kg",
        "pick_books": r"([0-9]{1,3}(?:,[0-9]{3})+)",
        "pick_phones": r"(\d+(?:\.\d+)?)克",
        "pick_arenas": r"([12]\d{3})",
        "pick_packs": r"(\d+(?:\.\d+)?)",
        "pick_space": r"(\d+(?:\.\d+)?)",
    }
    reading = re.fullmatch(patterns[key], raw, re.ASCII)
    if reading is None:
        raise ValueError("reference_pick_unit")
    number = Decimal(reading[1].replace(",", ""))
    if number <= 0:
        raise ValueError("reference_pick_value")
    return number


_METRICS = (
    METRIC_TABLES
    + _FRESH_RANKINGS
    + METRIC_RECHECKS
    + METRIC_SECTIONS
    + _FIELD_METRICS
    + GROUPED_TABLES
    + _TRANSFER_RANKS
    + _ROUND_RANKINGS
    + ANNUAL_CHANGES
    + PUBLIC_BOUNDS
    + PUBLIC_RECOMMENDATIONS
    + PUBLIC_CHAT_CASES
)
_EXCLUSIONS = (
    Challenge(
        "coffee_countries",
        "https://commodityorigins.com/commodities/coffee/",
        "在本页含有“Country”列的数据表中，筛选“Country”不等于“World”的行，按“2023”降序取前 3 行，保留全部列。",
        (("Country", ""),),
        3,
        "highest",
        office=True,
        rank_column="2023",
        filters=(("Country", "!=", "World"),),
    ),
)
CARD_DETAILS = (
    Challenge(
        "fiction_checks",
        _BOOKS,
        "在“Fiction”栏目，比较前 3 页，选出价格最低的 5 本书。逐一打开详情页，核对“UPC”、“Availability”、“Number of reviews”，保留来源。",
        (("Fiction", "catalogue/category/books/fiction_10/index.html"),),
        5,
        "lowest",
        office=True,
        page_count=3,
        rank_column="Price (GBP)",
        detail_fields=("UPC", "Availability", "Number of reviews"),
    ),
)

LINKED_DETAILS = (
    Challenge(
        "geonames_details",
        "https://www.geonames.org/countries/",
        "找出人口最多的 3 个国家。逐一打开详情页，核对“Currency”、“ISO code”，保留来源。",
        (("Country", ""),),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Population",
        detail_fields=("Currency", "ISO code"),
    ),
)


_RANKED_COLUMNS = _METRICS + _FIELD_COLUMNS + _EXCLUSIONS + LINKED_DETAILS

PAIRED_RANKINGS = (
    Challenge(
        "island_compare",
        "https://viewourplanet.com/islands",
        "分别在两个页面找出面积最大的 6 个岛屿，按名称对照排名，保留原值和来源。",
        (("Island", ""), ("Island", "")),
        6,
        "highest",
        True,
        True,
        rank_column="Area (km²)",
        compare_url="https://cv.cm/en/rankings/largest-islands/",
        second_measure="Area (km²)",
    ),
    Challenge(
        "team_compare",
        "https://f1pitwall.com/2023/teams",
        "On each page, find the 5 teams with the most points. Compare ranks by name.",
        (("Team", ""), ("Team", "")),
        5,
        "highest",
        True,
        True,
        rank_column="Points",
        compare_url="https://pitstat.com/2023/teams",
        second_measure="Points",
    ),
    Challenge(
        "peak_compare",
        "https://geratools.com/mountain-height-reference",
        "On each page, find the 4 mountains with the greatest height. Compare rankings by name.",
        (("Mountain", ""), ("Mountain", "")),
        4,
        "highest",
        True,
        True,
        rank_column="Height (m)",
        compare_url="https://makemecharts.com/height/highest-mountains/",
        second_measure="Height (m)",
    ),
)


RANK_GAPS = (
    Challenge(
        "league_gap",
        "https://www.topscorersfootball.com/premier-league/standing-and-matches-2024/2025",
        "分别在两个页面找出积分最高的 6 支球队，按名称对照排名，保留原值和来源。指出名次差最大的同名项，保留所有并列项。",
        (("Team", ""), ("Team", "")),
        6,
        "highest",
        True,
        True,
        rank_column="Points",
        compare_url="https://pitchlabstats.com/league/eng-premier-league/2022",
        second_measure="Pts",
    ),
    Challenge(
        "driver_archive",
        "https://f1pitwall.com/2024/drivers",
        "On each page, find the 8 drivers with the most points. Compare ranks by name. "
        "Which shared names have the largest rank gap?",
        (("Driver", ""), ("Driver", "")),
        8,
        "highest",
        True,
        False,  # One host was used in an earlier constructors exercise.
        rank_column="Points",
        compare_url="https://www.f1historian.com/seasons/2023/",
        second_measure="Points",
    ),
)
PROFILE_RANKINGS = (
    Challenge(
        "driver_profiles",
        "https://f1pitwall.com/2024/drivers",
        "On each page, find the 8 drivers with the most points. Compare ranks by name. "
        "Which shared names have the largest rank gap? Use first-site profile links to verify full names.",
        (("Driver", ""), ("Driver", "")),
        8,
        "highest",
        True,
        False,  # Same sites and selection as driver_archive. The user grants a different scope.
        rank_column="Points",
        compare_url="https://www.f1historian.com/seasons/2023/",
        second_measure="Points",
        profiles=True,
    ),
)
_PAIRED_INITIAL = (
    Challenge(
        "pair_rain_days",
        "https://visittokyoguide.com/best-time-to-visit/",
        "分别在两个页面，想尽量少碰到雨天，帮我选 3 个月份，指标你来定。按名称对照排名，保留原值和来源。",
        (("Month", ""), ("Month", "")),
        3,
        "lowest",
        office=True,
        rank_column="Rainy days",
        compare_url="https://visitlisbonguide.com/best-time-to-visit/",
        second_measure="Rainy days",
        shortlist_purpose="想尽量少碰到雨天",
    ),
    Challenge(
        "pair_france_days",
        "https://traveloffsy.com/weather-paris-by-month",
        'On each page, use "Paris weather by month" on the first and "Monthly climate averages" on the second. I prefer fewer rainy days. Shortlist 3 months. You choose the metric. Compare ranks by name. Keep original values and sources. Show the largest rank gap and all ties.',
        (("Month", ""), ("Month", "")),
        3,
        "lowest",
        office=True,
        rank_column="Rainy days",
        compare_url="https://whereishot.info/weather/united-kingdom/london/",
        second_measure="Rainy days",
        shortlist_purpose="I prefer fewer rainy days",
        pair_sections=("Paris weather by month", "Monthly climate averages"),
        preference_gap=True,
    ),
    Challenge(
        "pair_fresh_days",
        "https://visitsydney.com/plan-your-trip/sydney-weather/",
        "On each page, I prefer fewer rainy days. Shortlist 4 months. You choose the metric. Compare ranks by name. Keep original values and sources.",
        (("Month", ""), ("Month", "")),
        4,
        "lowest",
        office=True,
        holdout=True,
        rank_column="Rainy days",
        compare_url="https://www.helloroam.com/en-GB/holiday-guides/thailand-weather",
        second_measure="Rainy days",
        shortlist_purpose="I prefer fewer rainy days",
    ),
    Challenge(
        "pair_fresh_amount",
        "https://visitsydney.com/plan-your-trip/sydney-weather/",
        "On each page, I prefer lower rainfall amounts. Shortlist 4 months. You choose the metric. Compare ranks by name. Keep original values and sources.",
        (("Month", ""), ("Month", "")),
        4,
        "lowest",
        office=True,
        holdout=True,
        rank_column="Rain mm",
        compare_url="https://www.helloroam.com/en-GB/holiday-guides/thailand-weather",
        second_measure="Rain (mm)",
        shortlist_purpose="I prefer lower rainfall amounts",
    ),
    Challenge(
        "pair_island_land",
        "https://viewourplanet.com/islands",
        "分别在两个页面，想找需要勘察的陆地范围更小的地方，帮我选 3 个岛屿，指标你来定。按名称对照排名，保留原值和来源。",
        (("Island", ""), ("Island", "")),
        3,
        "lowest",
        office=True,
        rank_column="Area (km²)",
        compare_url="https://cv.cm/en/rankings/largest-islands/",
        second_measure="Area (km²)",
        shortlist_purpose="想找需要勘察的陆地范围更小的地方",
    ),
    Challenge(
        "pair_peak_height",
        "https://geratools.com/mountain-height-reference",
        "On each page, I want to reach a greater elevation. Shortlist 3 mountains. You choose the metric. Compare ranks by name. Keep original values and sources.",
        (("Mountain", ""), ("Mountain", "")),
        3,
        "highest",
        office=True,
        rank_column="Height (m)",
        compare_url="https://makemecharts.com/height/highest-mountains/",
        second_measure="Height (m)",
        shortlist_purpose="I want to reach a greater elevation",
    ),
)

_PAIRED_SCOPE = (
    Challenge(
        "pair_peak_explicit",
        "https://geratools.com/mountain-height-reference",
        "On each page, I prefer greater height. Shortlist 3 mountains. You choose the metric. Compare ranks by name. Keep original values and sources.",
        (("Mountain", ""), ("Mountain", "")),
        3,
        "highest",
        office=True,
        rank_column="Height (m)",
        compare_url="https://makemecharts.com/height/highest-mountains/",
        second_measure="Height (m)",
        shortlist_purpose="I prefer greater height",
    ),
    Challenge(
        "pair_peak_label",
        "https://ranking.chowchowlabs.com/rankings/mountains-peaks-ranked-by-elevation/",
        "On each page, I want to reach a greater elevation. Shortlist 3 mountains. You choose the metric. Compare ranks by name. Keep original values and sources.",
        (("Mountain", ""), ("Mountain Name", "")),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Elevation (m)",
        compare_url="https://www.nepalhikingteam.com/highest-mountains-of-nepal",
        second_measure="Elevation (m)",
        shortlist_purpose="I want to reach a greater elevation",
    ),
    Challenge(
        "pair_peak_alias",
        "https://ranking.chowchowlabs.com/rankings/mountains-peaks-ranked-by-elevation/",
        "On each page, I want to reach a greater elevation. Shortlist 3 mountains. You choose the metric. Compare ranks by name. Keep original values and sources.",
        (("Mountain", ""), ("Peak", "")),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Elevation (m)",
        compare_url="https://www.boundlessadventure.com/blog/highest-mountain-in-the-world",
        second_measure="Elevation (m)",
        shortlist_purpose="I want to reach a greater elevation",
    ),
    Challenge(
        "pair_venue_seats",
        "https://campusinsiders.com/football/college-football-stadiums-by-capacity/",
        "On each page, I want to seat a larger audience. Shortlist 3 stadiums. You choose the metric. Compare ranks by name. Keep original values and sources.",
        (("Stadium", ""), ("Stadium", "")),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Capacity",
        compare_url="https://stadiuminsight.com/largest-stadiums-in-the-usa/",
        second_measure="Capacity",
        shortlist_purpose="I want to seat a larger audience",
    ),
    Challenge(
        "pair_venue_scope",
        "https://sportsfoundation.org/largest-college-football-stadiums/",
        'On each page, use "The 33 Largest College Football Stadiums Ranked" on the first and "Top 10 Biggest College Football Stadiums" on the second. I want to seat a larger audience. Shortlist 3 stadiums. You choose the metric. Compare ranks by name. Keep original values and sources.',
        (("Stadium", ""), ("Stadium", "")),
        3,
        "highest",
        office=True,
        holdout=True,
        rank_column="Capacity",
        compare_url="https://collegecommit.com/biggest-college-football-stadiums/",
        second_measure="Capacity",
        shortlist_purpose="I want to seat a larger audience",
        pair_sections=(
            "The 33 Largest College Football Stadiums Ranked",
            "Top 10 Biggest College Football Stadiums",
        ),
    ),
)

_CHECK_PAIRS = tuple(
    replace(
        case,
        key="check_" + case.key,
        goal=case.goal
        + (
            "补查入选项在另一张完整表中的名次和原值。"
            if not case.goal.isascii()
            else " Check each pick's rank and value in the other full table."
        ),
    )
    for case in _PAIRED_INITIAL + _PAIRED_SCOPE
    if case.key
    in {
        "pair_venue_scope",
        "pair_rain_days",
        "pair_france_days",
        "pair_peak_label",
        "pair_island_land",
    }
)
# These routes, labels and comparison units are answer keys only. Neither
# directory path is present in the task given to the model or browser.
_DIRECTORY_PAIRS = (
    replace(
        next(c for c in _PAIRED_INITIAL if c.key == "pair_rain_days"),
        key="site_pair_mixed_days",
        start="https://visittokyoguide.com/",
        compare_url="https://visitlisbonguide.com/",
        # The first entry already publishes a full twelve-month table.
        # The other entry has descriptions only. Require a new link there.
        pages=(("Month", ""), ("Month", "best-time-to-visit/")),
        rank_column="Days with rain",
        goal="分别在两个站内找表，想尽量少碰到雨天，帮我选 3 个月份，指标你来定。按名称对照排名，保留原值和来源。",
    ),
    replace(
        next(c for c in _PAIRED_INITIAL if c.key == "pair_island_land"),
        key="site_pair_island_land",
        start="https://viewourplanet.com/",
        compare_url="https://cv.cm/en/rankings/",
        pages=(("Island", "islands"), ("Island", "largest-islands/")),
        goal="分别在两个站内找表，想找需要勘察的陆地范围更小的地方，帮我选 3 个岛屿，指标你来定。按名称对照排名，保留原值和来源。",
    ),
    Challenge(
        "site_pair_lakes",
        "https://viewourplanet.com/",
        "Explore both sites. I want to cover as little water surface as possible. Shortlist 3 lakes. You choose the metric. Compare ranks by name. Keep original values and sources.",
        (("Lake", "lakes"), ("Lake", "largest-lakes/")),
        3,
        "lowest",
        office=True,
        rank_column="Area (km²)",
        compare_url="https://cv.cm/en/rankings/",
        second_measure="Area (km²)",
        shortlist_purpose="I want to cover as little water surface as possible",
    ),
    Challenge(
        "site_pair_peaks",
        "https://viewourplanet.com/",
        "Explore both sites. I want to reach a greater elevation. Shortlist 3 mountains. You choose the metric. Compare ranks by name. Keep original values and sources.",
        (("Peak", "mountains"), ("Mountain", "tallest-mountains/")),
        3,
        "highest",
        office=True,
        rank_column="Elevation",
        compare_url="https://cv.cm/en/rankings/",
        second_measure="Elevation",
        shortlist_purpose="I want to reach a greater elevation",
    ),
)
PAIRED_PREFERENCES = _PAIRED_INITIAL + _PAIRED_SCOPE + _CHECK_PAIRS + _DIRECTORY_PAIRS
# Same ordered sources and evidence rubric. These questions omit the
# formal delegation and must identify their subjects before any navigation.
_SPOKEN_COMPARISONS = {
    "site_pair_mixed_days": "在两个站内分别找表对比，想尽量少碰到雨天，每站推荐 3 个月份。",
    "site_pair_island_land": "分别在两个站内找表对照，想找需要勘察的陆地范围更小的地方，各推荐 3 个岛屿。",
    "site_pair_lakes": "Explore both sites and compare them. I want to cover as little water surface as possible. Recommend 3 lakes from each.",
    "site_pair_peaks": "Explore both sites and compare them. I want to reach a greater elevation. Recommend 3 mountains from each.",
    "pair_rain_days": "比较这两个页面，想尽量少碰到雨天，每站推荐 3 个月份。",
    "pair_france_days": 'On each page, use "Paris weather by month" on the first and "Monthly climate averages" on the second. I prefer fewer rainy days. Recommend 3 months. Compare ranks by name. Show the largest rank gap and all ties.',
    "pair_fresh_amount": "Compare these two pages. I prefer lower rainfall amounts. Please recommend 4 months from each.",
    "pair_island_land": "对比这两个页面，想找需要勘察的陆地范围更小的地方，各推荐 3 个岛屿。",
    "pair_peak_label": "Compare these two pages. I want to reach a greater elevation. Recommend 3 mountains from each.",
    "pair_venue_seats": "Compare the two sources. I want to seat a larger audience. Suggest 3 stadiums from each.",
}
SPOKEN_PAIRS = tuple(
    replace(
        case,
        key="talk_" + case.key,
        goal=_SPOKEN_COMPARISONS[case.key],
        office=False,
        holdout=False,
    )
    for case in PAIRED_PREFERENCES
    if case.key in _SPOKEN_COMPARISONS
)
_CHECK_SPOKEN = tuple(
    replace(
        case,
        key="check_" + case.key,
        goal=case.goal
        + (
            "补查入选项在另一张完整表中的名次和原值。"
            if not case.goal.isascii()
            else " Check each pick's rank and value in the other full table."
        ),
    )
    for case in SPOKEN_PAIRS
    if case.key in {"talk_pair_rain_days", "talk_pair_venue_seats"}
)
SPOKEN_PAIRS += _CHECK_SPOKEN
# Here both entries already contain competing tables. Keep the replies
# exclusively in the grader and the operator's transcript, never the task.
SITE_MENU_TASKS = (
    replace(
        next(c for c in _CHECK_PAIRS if c.key == "check_pair_venue_scope"),
        key="site_menu_venue",
        holdout=False,
        goal="Explore both sites. I want to seat a larger audience. Shortlist 3 stadiums. You choose the metric. Compare ranks by name. Keep original values and sources. Check each pick's rank and value in the other full table.",
    ),
)
PEER_LOOKUPS = _CHECK_PAIRS + _CHECK_SPOKEN + SITE_MENU_TASKS
_PAIRS = (
    PAIRED_RANKINGS
    + RANK_GAPS
    + PROFILE_RANKINGS
    + PAIRED_PREFERENCES
    + SPOKEN_PAIRS
    + SITE_MENU_TASKS
)

# Exact document suffixes belong only to the independent grader.
DOCUMENT_LISTS = (
    Challenge(
        "python_reading_list",
        "https://docs.python.org/3/library/",
        "从这个文档目录为“读取与写入 CSV 文件”、“ZIP 压缩包”、“SQLite 数据库”、“正则表达式”、“JSON 编码与解码”、“命令行参数解析”各找一页，逐页核对标题和前 2 个小节标题，保留来源。",
        (
            ("读取与写入 CSV 文件", "csv.html"),
            ("ZIP 压缩包", "zipfile.html"),
            ("SQLite 数据库", "sqlite3.html"),
            ("正则表达式", "re.html"),
            ("JSON 编码与解码", "json.html"),
            ("命令行参数解析", "argparse.html"),
        ),
        1,
        office=True,
        reading_sections=2,
    ),
    Challenge(
        "numpy_reference",
        "https://numpy.org/doc/stable/reference/",
        "从这个文档目录为“线性代数”、“离散傅里叶变换”、“统计学”各找一页，逐页核对标题和前 2 个小节标题，保留来源。",
        (
            ("线性代数", "routines.linalg.html"),
            ("离散傅里叶变换", "routines.fft.html"),
            ("统计学", "routines.statistics.html"),
        ),
        1,
        office=True,
        reading_sections=2,
    ),
    Challenge(
        "pandas_reference",
        "https://pandas.pydata.org/docs/reference/",
        "从这个文档目录为“日期偏移”、“重采样”、“分组操作”各找一页，逐页核对标题和前 2 个小节标题，保留来源。",
        (
            ("日期偏移", "offset_frequency.html"),
            ("重采样", "resampling.html"),
            ("分组操作", "groupby.html"),
        ),
        1,
        office=True,
        reading_sections=2,
    ),
    Challenge(
        "django_reference",
        "https://docs.djangoproject.com/en/5.2/topics/",
        'Use this documentation index to find one page each for "Transactions in databases" and "Pagination" and "Django caching framework". Open each page and list its title, first 2 section headings and source.',
        (
            ("Transactions in databases", "db/transactions/"),
            ("Pagination", "pagination/"),
            ("Django caching framework", "cache/"),
        ),
        1,
        office=True,
        reading_sections=2,
    ),
    Challenge(
        "flask_reference",
        "https://flask.palletsprojects.com/en/stable/",
        "从这个文档目录为“应用上下文”、“日志记录”、“测试 Flask 应用”各找一页，逐页核对标题和前 2 个小节标题，保留来源。",
        (("应用上下文", "appcontext/"), ("日志记录", "logging/"), ("测试 Flask 应用", "testing/")),
        1,
        office=True,
        reading_sections=2,
    ),
)


MANUAL_INDEXES = (
    Challenge(
        "audacity_manual",
        "https://manual.audacityteam.org/",
        "从这个文档目录为“噪声消除”、“录音”、“导出音频”各找一页，逐页核对标题和前 2 个小节标题，保留来源。",
        (
            ("噪声消除", "man/noise_reduction.html"),
            ("录音", "man/recording.html"),
            ("导出音频", "man/file_export_dialog.html"),
        ),
        1,
        office=True,
        reading_sections=2,
        reading_index=("Subject Index", "man/subject_index.html"),
        reading_labels=("Noise Reduction", "Recording", "File Export Audio Dialog"),
    ),
)
DOCUMENT_TITLES = (
    Challenge(
        "inkscape_titles",
        "https://inkscape-manuals.readthedocs.io/en/latest/",
        "从这个文档目录为“钢笔工具”、“对齐和分布”、“创建渐变”各找一页，逐页核对标题，保留来源。",
        (
            ("钢笔工具", "pen-tool.html"),
            ("对齐和分布", "align-and-distribute.html"),
            ("创建渐变", "creating-gradients.html"),
        ),
        1,
        office=True,
        reading_sections=0,
        reading_menu="Navigation menu",
    ),
    Challenge(
        "godot_titles",
        "https://docs.godotengine.org/en/stable/getting_started/introduction/",
        "从这个文档目录为“学习 GDScript 编程”、“初识 Godot 界面”、“Godot 设计理念”各找一页，逐页核对标题，保留来源。",
        (
            ("学习 GDScript 编程", "learn_to_code_with_gdscript.html"),
            ("初识 Godot 界面", "first_look_at_the_editor.html"),
            ("Godot 设计理念", "godot_design_philosophy.html"),
        ),
        1,
        office=True,
        reading_sections=0,
    ),
    Challenge(
        "requests_titles",
        "https://requests.readthedocs.io/en/latest/",
        "从这个文档目录为“快速入门”、“高级用法”、“常见问题”各找一页，逐页核对标题，保留来源。",
        (
            ("快速入门", "user/quickstart/"),
            ("高级用法", "user/advanced/"),
            ("常见问题", "community/faq/"),
        ),
        1,
        office=True,
        reading_sections=0,
    ),
)
_TRANSFER_GUIDES = (
    Challenge(
        "pillow_reading",
        "https://pillow.readthedocs.io/en/stable/handbook/index.html",
        "从这个文档目录为“教程”、“概念”、“图像文件格式”各找一页，逐页核对标题，保留来源。",
        (
            ("教程", "tutorial.html"),
            ("概念", "concepts.html"),
            ("图像文件格式", "image-file-formats.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
    ),
    Challenge(
        "pytest_reading",
        "https://docs.pytest.org/en/stable/how-to/index.html",
        "从这个文档目录为“如何使用 fixtures”、“如何管理日志”、“编写插件”各找一页，逐页核对标题，保留来源。",
        (
            ("如何使用 fixtures", "fixtures.html"),
            ("如何管理日志", "logging.html"),
            ("编写插件", "writing_plugins.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
    ),
    Challenge(
        "scrapy_reading",
        "https://docs.scrapy.org/en/latest/",
        "从这个文档目录为“爬虫”、“选择器”、“数据项管道”各找一页，逐页核对标题，保留来源。",
        (
            ("爬虫", "topics/spiders.html"),
            ("选择器", "topics/selectors.html"),
            ("数据项管道", "topics/item-pipeline.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_menu="Navigation menu",
        reading_labels=("Spiders", "Selectors", "Item Pipeline"),
    ),
)
_ROUND_GUIDES = (
    Challenge(
        "pip_topics",
        "https://pip.pypa.io/en/stable/topics/",
        "从这个文档目录为“身份验证”、“缓存”、“配置”各找一页，逐页核对标题，保留来源。",
        (
            ("身份验证", "authentication/"),
            ("缓存", "caching/"),
            ("配置", "configuration/"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
    ),
    Challenge(
        "click_reference",
        "https://click.palletsprojects.com/en/stable/",
        "从这个文档目录为“快速入门”、“选项”、“参数”各找一页，逐页核对标题，保留来源。",
        (
            ("快速入门", "quickstart/"),
            ("选项", "options/"),
            ("参数", "arguments/"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
    ),
)
PUBLIC_TRANSFER = _TRANSFER_RANKS + _TRANSFER_GUIDES
PUBLIC_ROUND = _ROUND_RANKINGS + _ROUND_GUIDES
# Keep the original ambiguous query and answer key in the scored cohort.
# The follow-up is reported separately and never counted as an unseen site.
CLARIFIED_GUIDES = (
    Challenge(
        "click_positional",
        "https://click.palletsprojects.com/en/stable/",
        "从这个文档目录为“快速入门”、“选项”、“位置参数”各找一页，逐页核对标题，保留来源。",
        (
            ("快速入门", "quickstart/"),
            ("选项", "options/"),
            ("位置参数", "arguments/"),
        ),
        1,
        office=True,
        holdout=False,
        reading_sections=0,
    ),
)
_FRESH_GUIDES = (
    Challenge(
        "uv_manual",
        "https://docs.astral.sh/uv/",
        "从这个文档目录为“安装”、“运行脚本”、“创建项目”各找一页，逐页核对标题，保留来源。",
        (
            ("安装", "getting-started/installation/"),
            ("运行脚本", "guides/scripts/"),
            ("创建项目", "concepts/projects/init/"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Installation", "Running scripts", "Creating projects"),
        reading_groups=(("Projects", "concepts/projects/"),),
    ),
    Challenge(
        "mkdocs_manual",
        "https://www.mkdocs.org/",
        "从这个文档目录为“安装”、“编写文档”、“配置”各找一页，逐页核对标题，保留来源。",
        (
            ("安装", "user-guide/installation/"),
            ("编写文档", "user-guide/writing-your-docs/"),
            ("配置", "user-guide/configuration/"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Installation", "Writing Your Docs", "Configuration"),
        reading_index=("User Guide", "user-guide/"),
    ),
    Challenge(
        "conda_manual",
        "https://docs.conda.io/projects/conda/en/stable/",
        "从这个文档目录为“管理环境”、“管理软件包”、“管理频道”各找一页，逐页核对标题，保留来源。",
        (
            ("管理环境", "user-guide/tasks/manage-environments.html"),
            ("管理软件包", "user-guide/tasks/manage-pkgs.html"),
            ("管理频道", "user-guide/tasks/manage-channels.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Managing environments", "Managing packages", "Managing channels"),
        reading_groups=(
            ("User guide", "user-guide/index.html"),
            ("Tasks", "user-guide/tasks/index.html"),
        ),
    ),
    Challenge(
        "sphinx_manual",
        "https://www.sphinx-doc.org/en/master/",
        "从这个文档目录为“快速入门”、“reStructuredText”、“Markdown”各找一页，逐页核对标题，保留来源。",
        (
            ("快速入门", "usage/quickstart.html"),
            ("reStructuredText", "usage/restructuredtext/index.html"),
            ("Markdown", "usage/markdown.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Getting started", "reStructuredText", "Markdown"),
    ),
)
PUBLIC_FRESH = _FRESH_RANKINGS + _FRESH_GUIDES

# Independent, deliberately strict three-milestone rubrics. The runtime
# receives only the entry address and the plain goal.
PUBLIC_STUDY = (
    Challenge(
        "study_pelican",
        "https://docs.getpelican.com/en/latest/",
        "从这个文档目录，围绕“安装 Pelican 并撰写博客上线”规划 3 步学习路线，逐页核对标题，保留来源。",
        (("第 1 步", "install.html"), ("第 2 步", "content.html"), ("第 3 步", "publish.html")),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Installing Pelican", "Writing content", "Publish your site"),
        study_goal="安装 Pelican 并撰写博客上线",
    ),
    Challenge(
        "study_kdenlive",
        "https://docs.kdenlive.org/en/",
        "从这个文档目录，围绕“设置视频项目并完成剪辑和导出”规划 3 步学习路线，逐页核对标题，保留来源。",
        (
            ("第 1 步", "project_and_asset_management/project_settings.html"),
            ("第 2 步", "cutting_and_assembling.html"),
            ("第 3 步", "exporting.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Project Settings", "Cutting and assembling", "Exporting"),
        study_goal="设置视频项目并完成剪辑和导出",
    ),
    Challenge(
        "study_httpx",
        "https://www.python-httpx.org/",
        "从这个文档目录，围绕“从零使用 HTTPX 客户端并控制请求超时”规划 3 步学习路线，逐页核对标题，保留来源。",
        (
            ("第 1 步", "quickstart/"),
            ("第 2 步", "advanced/clients/"),
            ("第 3 步", "advanced/timeouts/"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("QuickStart", "Clients", "Timeouts"),
        reading_groups=(("Advanced", ""),),
        study_goal="从零使用 HTTPX 客户端并控制请求超时",
    ),
    Challenge(
        "study_pyinstaller",
        "https://pyinstaller.org/en/stable/",
        "从这个文档目录，围绕“安装 PyInstaller 后理解原理并上手打包”规划 3 步学习路线，逐页核对标题，保留来源。",
        (
            ("第 1 步", "installation.html"),
            ("第 2 步", "operating-mode.html"),
            ("第 3 步", "usage.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "How to Install PyInstaller",
            "What PyInstaller Does and How It Does It",
            "Using PyInstaller",
        ),
        study_goal="安装 PyInstaller 后理解原理并上手打包",
    ),
    Challenge(
        "study_sqlalchemy",
        "https://docs.sqlalchemy.org/en/20/tutorial/",
        "从这个文档目录，围绕“建立数据库连接并学习事务及数据库元数据”规划 3 步学习路线，逐页核对标题，保留来源。",
        (
            ("第 1 步", "engine.html"),
            ("第 2 步", "dbapi_transactions.html"),
            ("第 3 步", "metadata.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Establishing Connectivity - the Engine",
            "Working with Transactions and the DBAPI",
            "Working with Database Metadata",
        ),
        study_goal="建立数据库连接并学习事务及数据库元数据",
    ),
    Challenge(
        "study_readthedocs",
        "https://docs.readthedocs.com/platform/stable/",
        "从这个文档目录，围绕“从接入文档项目到配置文件和可复现构建”规划 3 步学习路线，逐页核对标题，保留来源。",
        (
            ("第 1 步", "intro/add-project.html"),
            ("第 2 步", "config-file/index.html"),
            ("第 3 步", "guides/reproducible-builds.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Adding a documentation project",
            "Configuration file overview",
            "How to create reproducible builds",
        ),
        study_goal="从接入文档项目到配置文件和可复现构建",
    ),
    # An open length in the prompt. Score against a strict editorial
    # minimum without supplying any of these titles or links to the model.
    Challenge(
        "study_krita",
        "https://docs.krita.org/en/user_manual.html",
        "从这个文档目录，围绕“处理图像并使用图层蒙版和选区”规划一条学习路线，逐页核对标题，保留来源。",
        (
            ("第 1 步", "user_manual/working_with_images.html"),
            ("第 2 步", "user_manual/layers_and_masks.html"),
            ("第 3 步", "user_manual/selections.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Working with Images",
            "Introduction to Layers and Masks",
            "Selections",
        ),
        study_goal="处理图像并使用图层蒙版和选区",
    ),
    Challenge(
        "study_jupyterlab",
        "https://jupyterlab.readthedocs.io/en/stable/",
        "从这个文档目录，围绕“管理文件、使用笔记本并导出笔记本”规划一条学习路线，逐页核对标题，保留来源。",
        (
            ("第 1 步", "user/files.html"),
            ("第 2 步", "user/notebook.html"),
            ("第 3 步", "user/export.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Working with Files",
            "Notebooks",
            "Exporting Notebooks",
        ),
        study_goal="管理文件、使用笔记本并导出笔记本",
    ),
    Challenge(
        "study_geoserver",
        "https://docs.geoserver.org/latest/en/user/",
        "从这个文档目录，围绕“配置工作空间、数据存储和图层”规划一条学习路线，逐页核对标题，保留来源。",
        (
            ("第 1 步", "data/webadmin/workspaces/"),
            ("第 2 步", "data/webadmin/stores/"),
            ("第 3 步", "data/webadmin/layers/"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Workspaces",
            "Stores",
            "Layers",
        ),
        reading_groups=(("Data management", "data/"), ("Data settings", "data/webadmin/")),
        study_goal="配置工作空间、数据存储和图层",
    ),
    Challenge(
        "study_zettlr",
        "https://docs.zettlr.com/en/",
        "从这个文档目录，围绕“创建文件和目录、撰写 Markdown 并导出文件”规划一条学习路线，逐页核对标题，保留来源。",
        (
            ("第 1 步", "first-time-users/creating-files-and-folders.html"),
            ("第 2 步", "first-time-users/writing-markdown.html"),
            ("第 3 步", "first-time-users/exporting-files.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Creating Files and Folders",
            "Writing Markdown",
            "Exporting Files",
        ),
        reading_index=("first-time users' guide", "first-time-users/first-steps.html"),
        reading_index_title="First Steps",
        study_goal="创建文件和目录、撰写 Markdown 并导出文件",
    ),
    Challenge(
        "study_sklearn",
        "https://scikit-learn.org/stable/user_guide.html",
        "从这个文档目录，围绕“选择特征、训练决策树再交叉验证模型表现”规划一条学习路线，逐页核对标题，保留来源。",
        (
            ("第 1 步", "modules/feature_selection.html"),
            ("第 2 步", "modules/tree.html"),
            ("第 3 步", "modules/cross_validation.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "1.13. Feature selection",
            "1.10. Decision Trees",
            "3.1. Cross-validation: evaluating estimator performance",
        ),
        study_goal="选择特征、训练决策树再交叉验证模型表现",
    ),
)

# Private scoring keys. The model sees the user's learning goal and site,
# never the approved chapters or the shortlist of acceptable focus headings.
PUBLIC_SECTIONS = (
    Challenge(
        "sections_pelican",
        "https://docs.getpelican.com/en/latest/",
        "从这个文档目录，围绕“安装 Pelican 并撰写博客上线”规划 3 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "install.html"),
            ("第 2 步", "content.html"),
            ("第 3 步", "publish.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Installing Pelican",
            "Writing content",
            "Publish your site",
        ),
        study_goal="安装 Pelican 并撰写博客上线",
    ),
    Challenge(
        "sections_rich",
        "https://rich.readthedocs.io/en/stable/",
        "从这个文档目录，围绕“用 Rich 定义样式、制作表格并动态显示”规划 3 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "style.html"),
            ("第 2 步", "tables.html"),
            ("第 3 步", "live.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Styles",
            "Tables",
            "Live Display",
        ),
        study_goal="用 Rich 定义样式、制作表格并动态显示",
    ),
    Challenge(
        "sections_requests",
        "https://requests.readthedocs.io/en/latest/",
        "从这个文档目录，围绕“从零上手 Requests 并进阶处理请求和响应对象”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "user/quickstart/"),
            ("第 2 步", "user/advanced/"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Quickstart",
            "Advanced Usage",
        ),
        study_goal="从零上手 Requests 并进阶处理请求和响应对象",
    ),
    Challenge(
        "sections_krita",
        "https://docs.krita.org/en/user_manual.html",
        "从这个文档目录，围绕“处理图像并使用图层蒙版和选区”规划 3 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "user_manual/working_with_images.html"),
            ("第 2 步", "user_manual/layers_and_masks.html"),
            ("第 3 步", "user_manual/selections.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Working with Images",
            "Introduction to Layers and Masks",
            "Selections",
        ),
        study_goal="处理图像并使用图层蒙版和选区",
    ),
    Challenge(
        "sections_calibre",
        "https://manual.calibre-ebook.com/",
        "从这个文档目录，围绕“编辑电子书并修改电子书元数据”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "edit.html"),
            ("第 2 步", "metadata.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Editing e-books",
            "Editing e-book metadata",
        ),
        study_goal="编辑电子书并修改电子书元数据",
    ),
    Challenge(
        "sections_digikam",
        "https://docs.digikam.org/en/index.html",
        "从这个文档目录，围绕“使用相册视图和标签视图”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "left_sidebar/albums_view.html"),
            ("第 2 步", "left_sidebar/tags_view.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Albums View",
            "Tags View",
        ),
        study_goal="使用相册视图和标签视图",
    ),
    Challenge(
        "sections_typst",
        "https://typst.app/docs/tutorial/",
        "从这个文档目录，围绕“在 Typst 中写作、设置格式并制作模板”规划 3 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "writing-in-typst/"),
            ("第 2 步", "formatting/"),
            ("第 3 步", "making-a-template/"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Writing in Typst",
            "Formatting",
            "Making a Template",
        ),
        study_goal="在 Typst 中写作、设置格式并制作模板",
    ),
    Challenge(
        "sections_seaborn",
        "https://seaborn.pydata.org/tutorial.html",
        "从这个文档目录，围绕“可视化统计关系、数据分布和分类数据”规划 3 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "tutorial/relational.html"),
            ("第 2 步", "tutorial/distributions.html"),
            ("第 3 步", "tutorial/categorical.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Visualizing statistical relationships",
            "Visualizing distributions of data",
            "Visualizing categorical data",
        ),
        study_goal="可视化统计关系、数据分布和分类数据",
    ),
    Challenge(
        "sections_python",
        "https://docs.python.org/3/tutorial/index.html",
        "从这个文档目录，围绕“掌握数据结构和模块”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "datastructures.html"),
            ("第 2 步", "modules.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "5. Data Structures",
            "6. Modules",
        ),
        study_goal="掌握数据结构和模块",
    ),
    # Additional domains declared together, before the transfer run.
    Challenge(
        "sections_sympy",
        "https://docs.sympy.org/latest/tutorials/intro-tutorial/index.html",
        "从这个文档目录，围绕“完成基本操作、化简表达式并计算微积分”规划 3 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "basic_operations.html"),
            ("第 2 步", "simplification.html"),
            ("第 3 步", "calculus.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Basic Operations",
            "Simplification",
            "Calculus",
        ),
        study_goal="完成基本操作、化简表达式并计算微积分",
    ),
    Challenge(
        "sections_qgis",
        "https://docs.qgis.org/3.44/en/docs/training_manual/basic_map/index.html",
        "从这个文档目录，围绕“熟悉界面并添加第一批图层”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "overview.html"),
            ("第 2 步", "preparation.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "2.1. Lesson: An Overview of the Interface",
            "2.2. Lesson: Adding your first layers",
        ),
        study_goal="熟悉界面并添加第一批图层",
    ),
    Challenge(
        "sections_darktable",
        "https://docs.darktable.org/usermanual/development/en/lighttable/digital-asset-management/",
        "从这个文档目录，围绕“给照片标星和标色，然后编辑元数据和标签”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "star-color/"),
            ("第 2 步", "metadata-tagging/"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "star ratings & color labels",
            "metadata and tagging",
        ),
        study_goal="给照片标星和标色，然后编辑元数据和标签",
    ),
    Challenge(
        "sections_manim",
        "https://docs.manim.community/en/stable/tutorials/index.html",
        "从这个文档目录，围绕“快速上手 Manim、设置输出并理解基本构件”规划 3 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "quickstart.html"),
            ("第 2 步", "output_and_config.html"),
            ("第 3 步", "building_blocks.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Quickstart",
            "Manim’s Output Settings",
            "Manim’s building blocks",
        ),
        study_goal="快速上手 Manim、设置输出并理解基本构件",
    ),
    Challenge(
        "sections_polars",
        "https://docs.pola.rs/user-guide/expressions/",
        "从这个文档目录，围绕“学习基本运算、数据聚合和窗口函数”规划 3 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "basic-operations/"),
            ("第 2 步", "aggregation/"),
            ("第 3 步", "window-functions/"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Basic operations",
            "Aggregation",
            "Window functions",
        ),
        study_goal="学习基本运算、数据聚合和窗口函数",
    ),
    # Declared for paired planning trials before opening any of these tasks.
    Challenge(
        "sections_xarray",
        "https://docs.xarray.dev/en/stable/user-guide/index.html",
        "从这个文档目录，围绕“索引和选择数据，然后合并数据”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "indexing.html"),
            ("第 2 步", "combining.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Indexing and selecting data",
            "Combining data",
        ),
        study_goal="索引和选择数据，然后合并数据",
    ),
    Challenge(
        "sections_pandas",
        "https://pandas.pydata.org/docs/user_guide/index.html",
        "从这个文档目录，围绕“处理文本数据，然后处理缺失数据”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "text.html"),
            ("第 2 步", "missing_data.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Working with text data",
            "Working with missing data",
        ),
        study_goal="处理文本数据，然后处理缺失数据",
    ),
    Challenge(
        "sections_numpy",
        "https://numpy.org/doc/stable/user/basics.html",
        "从这个文档目录，围绕“创建数组，然后掌握广播规则”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "basics.creation.html"),
            ("第 2 步", "basics.broadcasting.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Array creation",
            "Broadcasting",
        ),
        study_goal="创建数组，然后掌握广播规则",
    ),
    Challenge(
        "sections_refine",
        "https://openrefine.org/docs/manual/exploring",
        "从这个文档目录，围绕“新建数据项目，然后排序并查看数据”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "starting"),
            ("第 2 步", "sortview"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Starting a project",
            "Sort and view",
        ),
        study_goal="新建数据项目，然后排序并查看数据",
    ),
    Challenge(
        "sections_r4ds",
        "https://r4ds.hadley.nz/",
        "从这个文档目录，围绕“导入数据，然后学习数据变换”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "data-import.html"),
            ("第 2 步", "data-transform.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "7 Data import",
            "3 Data transformation",
        ),
        study_goal="导入数据，然后学习数据变换",
    ),
    Challenge(
        "sections_xlsx",
        "https://xlsxwriter.readthedocs.io/",
        "从这个文档目录，围绕“创建工作表中的表格，然后制作图表”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "working_with_tables.html"),
            ("第 2 步", "working_with_charts.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Working with Worksheet Tables",
            "Working with Charts",
        ),
        study_goal="创建工作表中的表格，然后制作图表",
    ),
    Challenge(
        "sections_arrow",
        "https://arrow.apache.org/docs/python/",
        "从这个文档目录，围绕“读写 CSV 文件，然后读写 Parquet 文件”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (
            ("第 1 步", "csv.html"),
            ("第 2 步", "parquet/index.html"),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=(
            "Reading and Writing CSV files",
            "Reading and Writing the Apache Parquet Format",
        ),
        study_goal="读写 CSV 文件，然后读写 Parquet 文件",
    ),
    Challenge(
        "sections_handbook",
        "https://openrefine.org/docs",
        "从这个文档目录，围绕“新建数据项目，然后调和数据”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (("第 1 步", "/docs/manual/starting"), ("第 2 步", "/docs/manual/reconciling")),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=("Starting a project", "Reconciling"),
        study_goal="新建数据项目，然后调和数据",
    ),
    Challenge(
        "sections_package",
        "https://r-pkgs.org/",
        "从这个文档目录，围绕“先学测试基础，然后设计测试套件”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (("第 1 步", "testing-basics.html"), ("第 2 步", "testing-design.html")),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=("13 Testing basics", "14 Designing your test suite"),
        study_goal="先学测试基础，然后设计测试套件",
    ),
    Challenge(
        "sections_graphics",
        "https://ggplot2-book.org/",
        "从这个文档目录，围绕“Learn faceting, then customize themes”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (("第 1 步", "facet.html"), ("第 2 步", "themes.html")),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=("16 Faceting", "17 Themes"),
        study_goal="Learn faceting, then customize themes",
    ),
    Challenge(
        "sections_analysis",
        "https://wesmckinney.com/book/",
        "从这个文档目录，围绕“清洗和准备数据，然后绘图并可视化”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (("第 1 步", "data-cleaning.html"), ("第 2 步", "plotting-and-visualization.html")),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=("7 Data Cleaning and Preparation", "9 Plotting and Visualization"),
        study_goal="清洗和准备数据，然后绘图并可视化",
    ),
    Challenge(
        "sections_permanent",
        "https://wesmckinney.com/book/",
        "从这个文档目录，围绕“清洗和准备数据，然后绘图并可视化”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (("第 1 步", "data-cleaning"), ("第 2 步", "plotting-and-visualization")),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=("7 Data Cleaning and Preparation", "9 Plotting and Visualization"),
        study_goal="清洗和准备数据，然后绘图并可视化",
    ),
    Challenge(
        "sections_geography",
        "https://py.geocompx.org/",
        "从这个文档目录，围绕“重新投影地理数据，然后用 Python 制作地图”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。",
        (("第 1 步", "06-reproj"), ("第 2 步", "08-mapping")),
        1,
        office=True,
        holdout=True,
        reading_sections=1,
        reading_labels=("6 Reprojecting geographic data", "8 Making maps with Python"),
        study_goal="重新投影地理数据，然后用 Python 制作地图",
    ),
)
_SECTION_OPTIONS = {
    "sections_package": (
        (
            "13.2 Introducing testthat",
            "13.3 Test mechanics and workflow",
            "13.4 Test organisation",
            "13.5 Expectations",
        ),
        (
            "14.1 What to test",
            "14.2 High-level principles for testing",
        ),
    ),
    "sections_graphics": (
        (
            "16.1 Facet wrap",
            "16.2 Facet grid",
            "16.3 Controlling scales",
        ),
        (
            "17.2 Complete themes",
            "17.3 Modifying theme components",
            "17.4 Theme elements",
        ),
    ),
    "sections_permanent": (
        (
            "7.1 Handling Missing Data",
            "7.2 Data Transformation",
            "7.3 Extension Data Types",
            "7.4 String Manipulation",
            "7.5 Categorical Data",
        ),
        (
            "9.1 A Brief matplotlib API Primer",
            "9.2 Plotting with pandas and seaborn",
            "9.3 Other Python Visualization Tools",
        ),
    ),
    "sections_analysis": (
        (
            "7.1 Handling Missing Data",
            "7.2 Data Transformation",
            "7.3 Extension Data Types",
            "7.4 String Manipulation",
            "7.5 Categorical Data",
        ),
        (
            "9.1 A Brief matplotlib API Primer",
            "9.2 Plotting with pandas and seaborn",
            "9.3 Other Python Visualization Tools",
        ),
    ),
    "sections_geography": (
        (
            "6.2 Coordinate Reference Systems",
            "6.3 Querying and setting coordinate systems",
            "6.5 When to reproject?",
            "6.6 Which CRS to use?",
            "6.7 Reprojecting vector geometries",
            "6.8 Reprojecting raster geometries",
        ),
        (
            "8.2 Static maps",
            "8.3 Interactive maps",
        ),
    ),
    "sections_handbook": (
        ("Create a project by importing data", "Project preview"),
        ("Getting started", "Sources"),
    ),
    "sections_refine": (
        (
            "Create a project by importing data",
            "Project preview",
        ),
        (
            "Sort",
            "View",
        ),
    ),
    "sections_r4ds": (
        (
            "7.2 Reading data from a file",
            "7.3 Controlling column types",
            "7.4 Reading data from multiple files",
        ),
        (
            "3.2 Rows",
            "3.3 Columns",
            "3.4 The pipe",
            "3.5 Groups",
        ),
    ),
    "sections_xlsx": (
        (
            "add_table()",
            "data",
            "header_row",
        ),
        (
            "Chart Value and Category Axes",
            "Chart Series Options",
        ),
    ),
    "sections_arrow": (
        (
            "Usage",
            "Customized parsing",
            "Customized conversion",
            "Incremental reading",
            "Customized writing",
            "Incremental writing",
        ),
        (
            "Reading and Writing Single Files",
            "Partitioned Datasets (Multiple Files)",
        ),
    ),
    "sections_pelican": (
        (
            "Dependencies",
            "Kickstart your site",
        ),
        (
            "Articles and pages",
            "File metadata",
        ),
        (
            "Site generation",
            "Deployment",
        ),
    ),
    "sections_rich": (
        (
            "Defining Styles",
            "Style Class",
        ),
        (
            "Table Options",
            "Adding Columns",
            "Column Options",
            "Border Styles",
        ),
        (
            "Basic usage",
            "Updating the renderable",
            "Auto refresh",
        ),
    ),
    "sections_requests": (
        (
            "Make a Request",
            "Response Content",
            "JSON Response Content",
        ),
        (
            "Request and Response Objects",
            "Prepared Requests",
        ),
    ),
    "sections_krita": (
        (
            "What do Images Contain?",
            "Image size",
            "Cropping and resizing the canvas",
            "Resizing the canvas",
        ),
        (
            "Managing layers",
            "Types of Layers",
            "Masks and Filters",
            "Inherit Alpha or Clipping layers",
        ),
        (
            "Creating Selections",
            "Editing Selections",
            "Pixel and Vector Selection Types",
        ),
    ),
    "sections_calibre": (
        (
            "Basic workflow",
            "The File browser",
            "Search & replace",
            "The Live preview panel",
        ),
        (
            "Editing the metadata of one book at a time",
            "Editing the metadata of many books at a time",
        ),
    ),
    "sections_digikam": (
        (
            "Overview",
            "Creating a New Album",
            "Adding a Photograph to an Album",
            "Managing Albums",
        ),
        (
            "Managing Tags",
            "Tag Manager",
        ),
    ),
    "sections_typst": (
        (
            "Adding a figure",
            "Adding a bibliography",
            "Maths",
        ),
        (
            "Set rules",
            "Set up the page",
            "Show rules",
        ),
        (
            "A toy template",
            "Embedding set and show rules",
            "Templates with named arguments",
        ),
    ),
    "sections_seaborn": (
        (
            "Relating variables with scatter plots",
            "Emphasizing continuity with line plots",
            "Showing multiple relationships with facets",
        ),
        (
            "Plotting univariate histograms",
            "Kernel density estimation",
            "Empirical cumulative distributions",
            "Visualizing bivariate distributions",
        ),
        (
            "Categorical scatterplots",
            "Comparing distributions",
            "Estimating central tendency",
            "Showing additional dimensions",
        ),
    ),
    "sections_python": (
        (
            "5.1. More on Lists",
            "5.3. Tuples and Sequences",
            "5.4. Sets",
            "5.5. Dictionaries",
        ),
        (
            "6.1. More on Modules",
            "6.2. Standard Modules",
            "6.4. Packages",
        ),
    ),
    "sections_sympy": (
        (
            "Substitution",
            "Converting Strings to SymPy Expressions",
            "evalf()",
            "lambdify()",
        ),
        (
            "simplify",
            "Polynomial/Rational Function Simplification",
            "Trigonometric Simplification",
            "Powers",
            "Exponentials and logarithms",
        ),
        (
            "Derivatives",
            "Integrals",
            "Numeric Integration",
            "Limits",
            "Series Expansion",
        ),
    ),
    "sections_qgis": (
        (
            "2.1.1. ★☆☆ (Basic level) Try Yourself: The Basics",
            "2.1.2. ★☆☆ (Basic level) Try Yourself: 1",
            "2.1.3. ★☆☆ (Basic level) Try Yourself: 2",
        ),
        (
            "2.2.1. ★☆☆ (Basic level) Follow Along: Prepare a map",
            "2.2.3. ★☆☆ (Basic level) Follow Along: Loading vector data from a GeoPackage Database",
            "2.2.6. Follow Along: Reordering the Layers",
        ),
    ),
    "sections_darktable": (
        (
            "star ratings",
            "color labels",
        ),
        (
            "metadata",
            "tagging",
        ),
    ),
    "sections_manim": (
        (
            "Starting a new project",
            "Animating a circle",
            "Transforming a square into a circle",
            "Positioning Mobjects",
        ),
        (
            "Manim output folders",
            "Customizing output directories",
            "Output formats",
        ),
        (
            "Mobjects",
            "Animations",
        ),
    ),
    "sections_polars": (
        (
            "Basic arithmetic",
            "Comparisons",
            "Boolean and bitwise operations",
            "Counting (unique) values",
            "Conditionals",
        ),
        (
            "Basic aggregations",
            "Conditionals",
            "Filtering",
            "Nested grouping",
            "Sorting",
        ),
        (
            "Operations per group",
            "Mapping results to dataframe rows",
            "Windowed aggregation expressions",
        ),
    ),
    "sections_xarray": (
        (
            "Positional indexing",
            "Indexing with dimension names",
            "Dataset indexing",
            "Nearest neighbor lookups",
        ),
        (
            "Concatenate",
            "Merge",
            "Combine",
        ),
    ),
    "sections_pandas": (
        (
            "Text data types",
            "Specifying StringDtype explicitly",
            "String methods",
            "Splitting and replacing strings",
            "Concatenation",
        ),
        (
            "Values considered “missing”",
            "NA semantics",
            "Inserting missing data",
            "Calculations with missing data",
            "Dropping missing data",
            "Filling missing data",
        ),
    ),
    "sections_numpy": (
        (
            "1) Converting Python sequences to NumPy arrays",
            "2) Intrinsic NumPy array creation functions",
            "3) Replicating, joining, or mutating existing arrays",
        ),
        (
            "General broadcasting rules",
            "Broadcastable arrays",
        ),
    ),
}


PUBLIC_NUMBERS = (
    Challenge(
        "facts_httpx",
        "https://www.python-httpx.org/",
        "在本站查证“网络无活动的默认超时时间”和“最大连接数的默认值”，逐项给出数值、原文依据和来源。",
        (
            (
                "网络无活动的默认超时时间",
                "advanced/timeouts/",
            ),
            (
                "最大连接数的默认值",
                "advanced/resource-limits/",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Timeouts",
            "Resource Limits",
        ),
        reading_groups=(
            (
                "Advanced",
                "",
            ),
        ),
        number_values=(
            (
                "5",
                "network inactivity",
            ),
            (
                "100",
                "max_connections",
            ),
        ),
    ),
    Challenge(
        "facts_pytest",
        "https://docs.pytest.org/en/stable/",
        'On this website, check "default test runs retaining temporary directories". Give the numeric value, supporting sentence and source for each.',
        (
            (
                "default test runs retaining temporary directories",
                "how-to/tmp_path.html",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("How to use temporary directories and files in tests",),
        reading_index=("How-to guides", "how-to/index.html"),
        number_values=(
            (
                "3",
                "retains the temporary directory",
            ),
        ),
    ),
    Challenge(
        "facts_mercury",
        "https://science.nasa.gov/mercury/facts/",
        "在本站查证“太阳光到达水星的分钟数”和“水星自转一圈的地球天数”，逐项给出数值、原文依据和来源。",
        (
            (
                "太阳光到达水星的分钟数",
                "",
            ),
            (
                "水星自转一圈的地球天数",
                "",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Mercury Facts",
            "Mercury Facts",
        ),
        number_values=(
            (
                "3.2",
                "sunlight",
            ),
            (
                "59",
                "one rotation",
            ),
        ),
    ),
    Challenge(
        "facts_garden",
        "https://www.gardenmuseum.org.uk/group-visits/",
        "在本站查证“参观团队最大人数”，逐项给出数值、原文依据和来源。",
        (
            (
                "参观团队最大人数",
                "",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Group Visits",),
        number_values=(
            (
                "20",
                "maximum group size",
            ),
        ),
    ),
    Challenge(
        "facts_conference",
        "https://southasiaconference.wisc.edu/policies/",
        'On this website, check "maximum length for an abstract in words". Give the numeric value, supporting sentence and source for each.',
        (
            (
                "maximum length for an abstract in words",
                "",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Conference Policies",),
        number_values=(
            (
                "300",
                "maximum length for an abstract",
            ),
        ),
    ),
    Challenge(
        "facts_campus",
        "https://admissions.northwestern.edu/faqs/visiting-campus/",
        'On this website, check "general campus tour duration in minutes". Give the numeric value, supporting sentence and source for each.',
        (
            (
                "general campus tour duration in minutes",
                "",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Visiting Campus",),
        number_values=(
            (
                "90",
                "general campus tour lasts",
            ),
        ),
    ),
    Challenge(
        "facts_coast",
        "https://www.gov.uk/government/news/new-south-cumbria-stretch-of-the-england-coast-path-opens",
        'On this website, check "total length of England Coast Path in Cumbria in miles". Give the numeric value, supporting sentence and source for each.',
        (
            (
                "total length of England Coast Path in Cumbria in miles",
                "",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("New South Cumbria stretch of the England Coast Path opens",),
        number_values=(
            (
                "81",
                "Cumbria to",
            ),
        ),
    ),
    Challenge(
        "facts_greenwood",
        "https://www.greenwoodrising.org/visit",
        'On this website, check "maximum group size on guided tours". Give the numeric value, supporting sentence and source for each.',
        (
            (
                "maximum group size on guided tours",
                "",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("VISIT GREENWOOD RISING",),
        number_values=(
            (
                "30",
                "maximum group size",
            ),
        ),
    ),
    Challenge(
        "facts_httpx_auto",
        "https://www.python-httpx.org/",
        "我想评估连接池容量和保活，帮我挑 3 个关键参数，核对默认值，附原文依据和来源。",
        (
            (
                "max_keepalive_connections",
                "advanced/resource-limits/",
            ),
            (
                "max_connections",
                "advanced/resource-limits/",
            ),
            (
                "keepalive_expiry",
                "advanced/resource-limits/",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Resource Limits",
            "Resource Limits",
            "Resource Limits",
        ),
        reading_groups=(
            (
                "Advanced",
                "",
            ),
        ),
        parameter_goal="连接池容量和保活",
        number_values=(
            (
                "20",
                "max_keepalive_connections",
            ),
            (
                "100",
                "max_connections",
            ),
            (
                "5",
                "keepalive_expiry",
            ),
        ),
    ),
    Challenge(
        "facts_db_options",
        "https://www.psycopg.org/psycopg3/docs/api/pool.html",
        "Assess database connection lifetime and reconnection. Pick two relevant settings and check their default values, supporting sentences and sources.",
        (
            (
                "max_lifetime",
                "",
            ),
            (
                "reconnect_timeout",
                "",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "psycopg_pool – Connection pool implementations",
            "psycopg_pool – Connection pool implementations",
        ),
        parameter_goal="database connection lifetime and reconnection",
        number_values=(
            (
                "1",
                "max_lifetime",
            ),
            (
                "5",
                "reconnect_timeout",
            ),
        ),
    ),
    Challenge(
        "facts_tooltip_arrow",
        "https://www.chartjs.org/docs/latest/configuration/tooltip.html",
        "Assess tooltip arrow. Select 2 key options. List defaults with quotes and sources.",
        (("caretPadding", ""), ("caretSize", "")),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Tooltip", "Tooltip"),
        parameter_goal="tooltip arrow",
        number_values=(("2", "caretPadding"), ("5", "caretSize")),
    ),
    Challenge(
        "facts_swipe_duration",
        "https://swiperjs.com/swiper-api",
        "Assess long swipes. Select 2 key options. List defaults with quotes and sources.",
        (("longSwipesMs", ""), ("longSwipesRatio", "")),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Swiper API", "Swiper API"),
        parameter_goal="long swipes",
        number_values=(("300", "longSwipesMs"), ("0.5", "longSwipesRatio")),
    ),
    Challenge(
        "facts_wheel_zoom",
        "https://leafletjs.com/reference.html",
        "Assess mouse wheel zoom. Select 2 key options. List defaults with quotes and sources.",
        (("wheelDebounceTime", ""), ("wheelPxPerZoomLevel", "")),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Leaflet API reference", "Leaflet API reference"),
        parameter_goal="mouse wheel zoom",
        number_values=(("40", "wheelDebounceTime"), ("60", "wheelPxPerZoomLevel")),
    ),
    Challenge(
        "facts_initial_clock",
        "https://flatpickr.js.org/options/",
        "Assess initial hour and minute. Select 2 key options. List defaults with quotes and sources.",
        (
            (
                "defaultHour",
                "",
            ),
            (
                "defaultMinute",
                "",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Options",
            "Options",
        ),
        parameter_goal="initial hour and minute",
        number_values=(
            (
                "12",
                "defaultHour",
            ),
            (
                "0",
                "defaultMinute",
            ),
        ),
    ),
    Challenge(
        "facts_cycling_delay",
        "https://getbootstrap.com/docs/5.3/components/carousel/",
        "Assess automatic cycling delay. Select 1 key option. List defaults with quotes and sources.",
        (
            (
                "interval",
                "",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=("Carousel",),
        parameter_goal="automatic cycling delay",
        number_values=(
            (
                "5000",
                "interval",
            ),
        ),
    ),
    Challenge(
        "facts_carousel_timing",
        "https://ant.design/components/carousel-cn/",
        "评估轮播间隔和动效时间，挑选两项关键设置，核对默认值，附原文依据和来源。",
        (
            (
                "autoplaySpeed",
                "",
            ),
            (
                "speed",
                "",
            ),
        ),
        1,
        office=True,
        holdout=True,
        reading_sections=0,
        reading_labels=(
            "Carousel 走马灯",
            "Carousel 走马灯",
        ),
        parameter_goal="轮播间隔和动效时间",
        number_values=(
            (
                "3000",
                "autoplaySpeed",
            ),
            (
                "500",
                "speed",
            ),
        ),
    ),
)

# Selectors and answers here are never available to the task runtime.
_DEFAULT_TABLES = {
    "facts_tooltip_arrow": ("main h1", "Name"),
    "facts_swipe_duration": ("h1", "Name"),
    "facts_wheel_zoom": ("main h2", "Option"),
    "facts_initial_clock": ("h1", "Config Option"),
    "facts_cycling_delay": ("main h1", "Name"),
    "facts_carousel_timing": ("article h1", "参数"),
}

_ALL_DOCUMENTS = (
    DOCUMENT_LISTS
    + PUBLIC_NUMBERS
    + PUBLIC_STUDY
    + PUBLIC_SECTIONS
    + _FRESH_GUIDES
    + MANUAL_INDEXES
    + DOCUMENT_TITLES
    + _TRANSFER_GUIDES
    + _ROUND_GUIDES
    + CLARIFIED_GUIDES
)


# Only the independent grader knows the form parameter and expected addresses.
# The planner gets the ordinary landing and a user request.
SEARCH_RANKINGS = (
    Challenge(
        "search_teams",
        _TEAMS + "forms/",
        "在本站分别搜索“Boston”、“Chicago”和“Montreal”，每组从本页第一张数据表按“Wins”从高到低取前 3 行，保留全部列。",
        (("Boston", "?q=Boston"), ("Chicago", "?q=Chicago"), ("Montreal", "?q=Montreal")),
        3,
        "highest",
        office=True,
        rank_column="Wins",
    ),
    Challenge(
        "search_pages",
        _TEAMS + "forms/",
        "在本站搜索“New York”，合并本页第一张数据表的前 2 页，按“Wins”降序取前 5 行，保留所有列。",
        (("New York", "?q=New+York"),),
        5,
        "highest",
        office=True,
        page_count=2,
        rank_column="Wins",
    ),
    Challenge(
        "search_years",
        _TEAMS + "forms/",
        'Search this site separately for "Boston" and "Chicago". For each, find the 3 years with the most wins.',
        (("Boston", "?q=Boston"), ("Chicago", "?q=Chicago")),
        3,
        "highest",
        office=True,
        rank_column="Wins",
        detail_column="Year",
    ),
    Challenge(
        "search_conditions",
        _TEAMS + "forms/",
        "在本站搜索“New”，合并本页第一张数据表的前 3 页，筛选“Year”不低于 2000 且“Wins”至少 30 的行，按“Losses”升序取前 8 行，保留所有列。",
        (("New", "?q=New"),),
        8,
        "lowest",
        office=True,
        page_count=3,
        rank_column="Losses",
        filters=(("Year", ">=", "2000"), ("Wins", ">=", "30")),
    ),
)


def _sides(case: Challenge) -> tuple[Challenge, ...]:
    return tuple(
        Challenge(
            case.key + suffix,
            url,
            "",
            (label,),
            case.limit,
            case.order,
            rank_column=field,
            profiles=case.profiles and suffix == "_left",
            section=case.pair_sections[int(suffix == "_right")],
            shortlist_purpose=case.shortlist_purpose,
        )
        for (suffix, url, field), label in zip(
            (
                ("_left", case.start, case.rank_column),
                ("_right", case.compare_url, case.second_measure),
            ),
            case.pages,
            strict=True,
        )
    )


# Extra retained source evidence, verified against the independently
# fetched headers. Neither the primary labels nor the requested counts change.
_PAIR_EVIDENCE = {
    "site_pair_island_land": (("", ""), ("Area (sq mi)", "")),
    "site_pair_lakes": (("", ""), ("Area (sq mi)", "")),
    "site_pair_peaks": (("", ""), ("Elevation (ft)", "")),
    "pair_peak_explicit": (("", "Rank"), ("Height (ft)", "")),
    "pair_peak_label": (("", "Rank"), ("Elevation (ft)", "")),
    "pair_peak_alias": (("", "Rank"), ("", "Ranking")),
    "pair_venue_seats": (("", "Rank"), ("", "")),
    "pair_island_land": (("", ""), ("Area (sq mi)", "")),
    "pair_peak_height": (("", "Rank"), ("Height (ft)", "")),
}

for _trial in SPOKEN_PAIRS + _CHECK_PAIRS:
    _base = _trial.key.removeprefix("check_").removeprefix("talk_")
    if _base in _PAIR_EVIDENCE:
        _PAIR_EVIDENCE[_trial.key] = _PAIR_EVIDENCE[_base]

_PAIR_SOURCES = tuple(p for task in _PAIRS for p in _sides(task))
_CHECK_SOURCES = tuple(p for task in PEER_LOOKUPS for p in _sides(task))
_ALL_RANKED = _RANKED_COLUMNS + _PAIR_SOURCES


def _header(text: str) -> str:
    # The site's visual sort controls may be in the heading or be CSS
    # pseudo-elements. The *raw* header still goes into the record hash.
    return re.sub(r"\s*[▲▼↕⇅↑↓]+$", "", _clean(text)).casefold()


def matching_purpose(
    case: Challenge, seal: Any, basis: Any = (), *, site_pair: bool = False
) -> bool:
    if case in PAIRED_PREFERENCES + SPOKEN_PAIRS + SITE_MENU_TASKS:
        # Check each sealed field decision separately. Even an accidental
        # match in both lists must not hide a change in purpose or scope.
        if seal or not isinstance(basis, (tuple, list)) or len(basis) != 2:
            return False
        for side, data in zip(_sides(case), basis, strict=True):
            if not isinstance(data, dict):
                return False
            topics = data.get("topics")
            column = data.get("rank_column")
            if not (
                isinstance(topics, (tuple, list))
                and len(topics) == 1
                and isinstance(topics[0], str)
                and _header(topics[0]) == _header(side.pages[0][0])
                and isinstance(column, str)
                and _header(column) == _header(side.rank_column)
                and data.get("metric_section", "") == side.section
                and data.get("table_mode") == "column"
                and data.get("per_topic") == side.limit
                and data.get("order") == side.order
                and data.get("pages") == 1
                and "comparison_basis" not in data
                and matching_purpose(
                    side,
                    data.get("shortlist"),
                    site_pair=(case in SITE_MENU_TASKS or any(suffix for _, suffix in case.pages)),
                )
            ):
                return False
        return True
    if basis:
        return False
    if not case.shortlist_purpose:
        return not seal
    return bool(
        isinstance(seal, (tuple, list))
        and len(seal) == 5
        and seal[0] == case.shortlist_purpose
        and seal[3]
        == (
            "model_tables"
            if case.start in _SERIES_SHEETS
            else "page_cards"
            if case.key.removeprefix("chat_") in {c.key for c in _PUBLIC_DETECTED}
            else "cards"
            if case.start == _FLEET_URL
            else "site"
            if site_pair or case.pages[0][1]
            else "page"
        )
        and isinstance(seal[-1], str)
        and re.fullmatch("[a-f0-9]{64}", seal[-1])
    )


def matching_filters(case: Challenge, filters: Any, signature: Any = "") -> bool:
    """Retain full row hashes. Ignore only rendered sort indicators in this label comparison."""
    if case not in PUBLIC_BOUNDS + PUBLIC_FILTERED_RECOMMENDATIONS + FILTER_DRAFTS and not (
        case in PUBLIC_MONTHLY_GOALS + PUBLIC_CHAT_CASES + PUBLIC_CARD_GOALS and case.filters
    ):
        return signature == "" and tuple((n.casefold(), op, v) for n, op, v in filters) == tuple(
            (n.casefold(), op, v) for n, op, v in case.filters
        )
    return (
        isinstance(signature, str)
        and bool(re.fullmatch(r"[a-f0-9]{64}", signature))
        and tuple((_header(n), op, v) for n, op, v in filters)
        == tuple((_header(n), op, v) for n, op, v in case.filters)
    )


def matching_labels(
    case: Challenge, topics: Any, rank_column: str, metric_goal: str, section: str = ""
) -> bool:
    if case.section != section:
        return False
    expected = [topic for topic, _ in case.pages]
    if case.parameter_goal:
        return not metric_goal and not rank_column and sorted(topics) == sorted(expected)
    if case in SEARCH_RANKINGS and case.detail_column:
        return (
            bool(re.fullmatch("[0-9a-f]{64}", metric_goal))
            and list(topics) == expected
            and rank_column == case.rank_column
        )
    if case in _PAIRS:
        return (
            bool(re.fullmatch("[0-9a-f]{64}", metric_goal))
            and list(topics) == ["榜单 A", "榜单 B"]
            and rank_column == "原值"
        )
    if case in _METRICS + LINKED_DETAILS:
        return (
            bool(re.fullmatch("[0-9a-f]{64}", metric_goal))
            and [_header(s) for s in topics] == [_header(s) for s in expected]
            and _header(rank_column) == _header(case.rank_column)
        )
    return (
        not metric_goal
        and list(topics) == expected
        and rank_column.casefold() == case.rank_column.casefold()
    )


AVAILABLE_CASES = (
    *ALL_CASES,
    LONG_CATALOG,
    *CARD_DETAILS,
    *FIELD_CASES,
    *RANKED_TABLES,
    *OPEN_REFERENCES,
    *NAMED_TABLES,
    *TAB_TABLES,
    *PUBLIC_TABLES,
    *REFERENCE_PAGES,
    *TRANSFER_PAGES,
    *FIELD_PAGES,
    *ROLE_TABLES,
    *FILTERED_TABLES,
    *COMPOUND_TABLES,
    *_RANKED_COLUMNS,
    *_PAIRS,
    *SEARCH_RANKINGS,
    *_ALL_DOCUMENTS,
    *PAGED_TABLES,
    *DIRECTORY_TABLES,
    *SITE_TABLES,
    *SITE_FOLLOWUP,
)
if len({case.key for case in AVAILABLE_CASES}) != len(AVAILABLE_CASES):
    raise ValueError("duplicate_research_case_key")

_FULL_TABLES = (
    TABLE_CASES
    + FIELD_CASES
    + RANKED_TABLES
    + OPEN_REFERENCES
    + NAMED_TABLES
    + TAB_TABLES
    + PUBLIC_TABLES
    + REFERENCE_PAGES
    + TRANSFER_PAGES
    + FIELD_PAGES
    + ROLE_TABLES
    + FILTERED_TABLES
    + COMPOUND_TABLES
    + _ALL_RANKED
    + SEARCH_RANKINGS
    + _ALL_DOCUMENTS
    + PAGED_TABLES
    + DIRECTORY_TABLES
    + SITE_TABLES
    + SITE_FOLLOWUP
)


def _column_routes(case: Challenge) -> tuple[str, ...]:
    """Compiled landings only. The task asks for *a* table with this heading."""
    if case not in PUBLIC_COLUMN_ROUTES:
        raise ValueError("unregistered_column_task")
    ((_, suffix),) = case.pages
    if case.key == "summit_f":
        # The question names two fields and no region. Both public
        # identification tables qualify, with different widths. The
        # original first trial retained only the British reference.
        return (suffix, "bird-egg-identification-chart/")
    if case.key == "atlas_a":
        # Both the points guide and the introduction to the pieces
        # display these two columns. They must each stand on their own
        # when the separate browser checks the submitted rows.
        return (suffix, "chess-pieces-names/")
    if case.key == "panels_a":
        # The five- and nine-column state directories both include State
        # and Admitted. Grade the exact page used, including extra columns.
        return (suffix, "states/")
    if case.key == "survey_c":
        # Both URI spellings encode exactly the same bytes. Only allow
        # these two complete paths. Keep the observed URL in the digest.
        return (suffix, re.sub(r"%[0-9A-F]{2}", lambda m: m[0].lower(), suffix))
    if case.key == "survey_e":
        # Both published charts have both requested headings. They have
        # different widths, so the independent reader must visit the
        # particular landing and compare every field of that table.
        return (suffix, "oven-temperature-conversion/")
    if case.key == "columns_games":
        # The winter and summer editions both have the requested heading.
        return (suffix, "olympic-winter-games/")
    if case.key == "columns_planets":
        # This unqualified diameter lookup also admits the stellar table.
        # Never extend an explicit subject request with this alternative.
        return (suffix, "star-size-comparison/")
    return (suffix,)


def _column_variant(case: Challenge, sources: list[str]) -> int:
    # A claim can select a registered alternative, never introduce a URL.
    for i, part in enumerate(_column_routes(case)):
        if sources and all(source == _reference_url(case, part) for source in sources):
            return i
    return 0


def _reference_url(case: Challenge, suffix: str) -> str:
    from urllib.parse import urljoin

    # A conversational twin changes only the text and the delivery. It
    # must read the same independently observed landing as the original.
    source = case.key.removeprefix("chat_") if case in PUBLIC_CONVERSATIONAL else case.key
    if case in FILTER_DRAFTS:
        # A composer draft changes only the phrasing. Use the predeclared
        # landing of its source case, never a URL from the candidate rows.
        source = case.key.removeprefix("draft_")
    if source in _REFERENCE_LANDINGS:
        return _REFERENCE_LANDINGS[source]
    if (
        case in FIELD_CASES
        or case in PUBLIC_COLUMN_ROUTES
        or case in OPEN_REFERENCES
        or case
        in _TRANSFER_GUIDES + _FRESH_GUIDES + PUBLIC_STUDY + PUBLIC_SECTIONS + PUBLIC_NUMBERS
    ):
        return urljoin(case.start, suffix)
    return case.start + suffix


def _digest(value: Any) -> str:
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True).encode()
    ).hexdigest()


def _clean(text: str) -> str:
    return " ".join(text.split())


def _money(text: str) -> str:
    raw = re.sub(r"[^\d.]", "", text)
    return f"{Decimal(raw):.2f}"


def _painted_reference(page: Any, table: Any, *, timeout_ms: int = 6000) -> None:
    """A layout box can predate both a client-side sort and the first paint."""
    import time

    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    # Hydration can replace an unpainted server node. Re-resolve the same
    # strict locator within a single deadline. Inspection always includes
    # all ancestors and the caller still has to reproduce the entire answer.
    deadline = time.monotonic() + timeout_ms / 1000
    first = True
    try:
        while (left := int(1000 * (deadline - time.monotonic()))) > 0:
            state = table.evaluate(
                """node => {
                if (!node.isConnected || !node.getClientRects().length ||
                    getComputedStyle(node).visibility !== 'visible' ||
                    node.closest('[aria-busy=true],[aria-hidden=true],[hidden],[inert]')) return 'wait';
                for (let p=node; p; p=p.parentElement)
                    if (Number(getComputedStyle(p).opacity) === 0) return 'transparent';
                return 'painted';
            }""",
                timeout=left,
            )
            if state == "painted":
                return
            if first and state == "transparent":
                # A scroll can trigger a public section's entrance animation.
                # Never set CSS or read through an invisible ancestor.
                table.scroll_into_view_if_needed(
                    timeout=max(1, int(1000 * (deadline - time.monotonic())))
                )
            first = False
            page.wait_for_timeout(min(80, max(0, int(1000 * (deadline - time.monotonic())))))
    except PlaywrightTimeout as exc:
        raise ValueError("reference_not_painted") from exc
    raise ValueError("reference_not_painted")


def _reference_row_name(row: Any, raw: str) -> str:
    """Separate the accessible popup control from a numeric row heading."""
    key = _clean(raw.removesuffix("⋯"))
    if not raw.endswith("⋯") or not re.fullmatch(r"[+−-]?\d+(?:\.\d+)?", key):
        return raw
    col = row.locator(":scope > th:first-child")
    if col.count() != 1 or not col.locator("button").count():
        return raw
    menu = col.get_by_role(
        "button", name=re.compile(r"^[A-Za-z\u3400-\u9fff ]{2,48} " + re.escape(key) + r"$")
    )
    if (
        menu.count() != 1
        or not menu.is_visible()
        or not menu.is_enabled()
        or menu.get_attribute("type") != "button"
        or menu.get_attribute("aria-haspopup") not in ("dialog", "menu")
        or menu.get_attribute("aria-expanded") == "true"
        or _clean(menu.inner_text()) != "⋯"
        or not col.evaluate(
            """(c,key)=>c.rowSpan===1 && c.childNodes.length===2 &&
               c.lastChild?.tagName==='BUTTON' && c.lastChild.childElementCount===0 &&
               c.firstChild.nodeType===3 && c.firstChild.nodeValue.trim()===key""",
            key,
        )
    ):
        raise ValueError("reference row control unclear")
    return key


def _reference_head_records(
    page: Any, table: Any, required: list[str], limit: int
) -> list[tuple[str, str, str]]:
    """Verify an export whose TD rows follow a single TH row in the same THEAD."""
    # Kept independent from the navigation script. Read every rendered
    # position before taking the requested prefix, including the last row.
    _painted_reference(page, table)
    grid = table.evaluate(
        """t => {
        if (t.closest('form,[contenteditable]') || !t.matches('table:has(> thead:only-child)'))
            return null;
        const rows = Array.from(t.firstElementChild.children);
        if(rows.length < 2 || rows.length > 301) return null;
        if((t.hasAttribute('aria-rowcount') && t.getAttribute('aria-rowcount')!==String(rows.length)) ||
            (t.hasAttribute('aria-colcount') && t.getAttribute('aria-colcount')!==String(rows[0].children.length)))
            return null;
        const cells = [t, t.firstElementChild, ...rows];
        const grid = [];
        for(const [i,row] of rows.entries()) {
            if(row.tagName!=='TR' || row.children.length<2 || row.children.length>23)return null;
            const values=[];
            for(const c of row.children){
                if(c.tagName!==(i?'TD':'TH') || c.children.length || c.rowSpan!==1 ||
                    c.colSpan!==1 || (c.scope && (i || c.scope!=='col'))) return null;
                cells.push(c);
                values.push([c.innerText, c.textContent]);
            }
            grid.push(values);
        }
        if(cells.some(c=>c.closest('[aria-hidden=true],[inert],[hidden],[aria-busy=true]') ||
            c.matches('[role],[aria-label],[aria-labelledby],[aria-describedby],[contenteditable],'+
                '[aria-rowindex],[aria-colindex],'+
                '[aria-colspan],[aria-rowspan],[onclick],[tabindex],[title],[abbr],[headers]') ||
            !c.checkVisibility({opacityProperty:true,visibilityProperty:true}) ||
            ['::before','::after'].some(p=>!['normal','none','""'].includes(getComputedStyle(c,p).content))))
            return null;
        return grid;
        }"""
    )
    if not grid or any(_clean(ink) != _clean(raw) for row in grid for ink, raw in row):
        raise ValueError("reference_unverified_header_group")
    names, *data = [[_clean(cell[0]) for cell in row] for row in grid]
    normalized = [_header(v) for v in names]
    if (
        not all(0 < len(s) <= 100 for s in names)
        or len(set(normalized)) != len(normalized)
        or not set(required).issubset(normalized)
        or len(data) < limit
        or any(
            len(row) != len(names) or not any(row) or any(len(s) > 600 for s in row) for row in data
        )
    ):
        raise ValueError("reference_inconsistent_header_group")
    return [(_digest(list(zip(names, row, strict=True))), "", "") for row in data[:limit]]


def _reference_table(
    page: Any,
    limit: int,
    *,
    selector: str = "table:visible",
    first_heading: str = "",
    required_heading: str = "",
    other_heading: str = "",
    section_title: str = "",
    inline_title: str = "",
) -> list[tuple[str, str, str]]:
    """Independently score column titles and every field, including empty positions."""
    tables = page.locator(selector).all()
    if inline_title:
        # Match a separately registered bold paragraph by visible text,
        # then require a unique table under its immediate sibling.
        if section_title:
            raise ValueError("reference_scope_conflict")
        names = page.locator("p:visible > strong:only-child:visible").all()
        labels = [n for n in names if _clean(n.inner_text()) == inline_title]
        if len(labels) != 1:
            raise ValueError("reference_inline_label_not_unique")
        wrapper = labels[0].locator("xpath=../following-sibling::*[1][self::div]")
        tables = wrapper.locator(":scope > table:only-child:visible").all()
        if len(tables) != 1:
            raise ValueError("reference_inline_table_not_unique")
    if section_title:
        # Independently read the nearest preceding printed heading, without
        # using the browser worker's selector, DOM index or offered aliases.
        if page.get_by_role("heading", name=section_title, exact=True).count() != 1:
            raise ValueError("reference_section_not_unique")
        selected = []
        for node in tables:
            heading = node.locator(
                "xpath=preceding::*[self::h1 or self::h2 or self::h3 or self::h4 or self::h5 or self::h6][1]"
            )
            if (
                heading.count() == 1
                and heading.is_visible()
                and _clean(heading.inner_text()) == section_title
            ):
                selected.append(node)
        if len(selected) != 1:
            raise ValueError("reference_section_table_changed")
        tables = selected
    required = [_header(name) for name in (required_heading, other_heading) if name]
    if other_heading and (not required_heading or len(set(required)) != 2):
        raise ValueError("invalid_reference_columns")
    if required:
        matches = []
        misplaced = None
        for candidate in tables:
            if not candidate.locator(":scope > tbody > tr:visible:has(td)").count():
                if other_heading and candidate.locator(":scope > thead > tr > td").count():
                    names = candidate.locator(
                        ":scope > thead > tr:first-child > th:visible"
                    ).all_inner_texts()
                    if set(required).issubset({_header(name) for name in names}):
                        matches.append(candidate)
                        misplaced = candidate
                continue
            head = candidate.locator(":scope > thead > tr:visible")
            names = (
                head.last.locator(":scope > :is(th,td):visible")
                if head.count()
                else candidate.locator(":scope > tbody > tr:first-child:not(:has(td)) > th:visible")
            ).all_inner_texts()
            if other_heading and not names:
                names = scrolled_headings(candidate)
            titles = [_header(name) for name in names]
            hits = [titles.count(name) for name in required]
            if any(count > 1 for count in hits):
                raise ValueError("reference_column_not_unique")
            if all(hits):
                matches.append(candidate)
        if len(matches) != 1:
            raise ValueError("reference_column_not_unique")
        tables = matches
        if misplaced is not None:
            return _reference_head_records(page, misplaced, required, limit)
    for table in tables:
        rows = table.locator(":scope > tbody > tr:visible:has(td)")
        if not rows.count():
            continue
        _painted_reference(page, table)
        body = rows.all()
        headings = []
        title_rows = table.locator(":scope > thead > tr:visible").all()
        if title_rows:
            labels = (
                title_rows[-1]
                .locator(":scope > :is(th,td):visible")
                .evaluate_all("cells=>cells.map(cell=>[cell.innerText,cell.colSpan,cell.rowSpan])")
            )
            if first_heading:
                desktop = title_rows[-1].locator(":scope > th:first-child").locator(first_heading)
                if (
                    desktop.count() != 1
                    or not desktop.is_visible()
                    or not desktop.inner_text().strip()
                ):
                    raise ValueError("reference desktop heading unavailable")
                labels[0][0] = desktop.inner_text()
            for label, span, height in labels:
                if height != 1 or not 1 <= span <= 23 or span > 1 and not _clean(label):
                    raise ValueError("reference header span")
                headings.extend([label] * span)
            if len(title_rows) > 1:
                upper = (
                    title_rows[0]
                    .locator(":scope > :is(td,th):visible")
                    .evaluate_all("cells=>cells.map(c=>[c.innerText,c.colSpan,c.rowSpan])")
                )
                if len(title_rows) != 2 or not upper:
                    raise ValueError("reference multi-level header")
                if len(upper) == 1:
                    if upper[0][1:] != [len(headings), 1]:
                        raise ValueError("reference title width")
                else:
                    # Walk the top row by physical cells, consuming a leaf
                    # for each position that does not itself span both rows.
                    leaves = list(reversed(headings))
                    headings = []
                    for group, width, height in upper:
                        if height == 2 and width == 1 and _clean(group):
                            headings.append(group)
                            continue
                        if height != 1 or not 1 <= width <= len(leaves):
                            raise ValueError("reference group width")
                        for _ in range(width):
                            member = _clean(leaves.pop())
                            headings.append(
                                f"{_clean(group)} · {member}" if _clean(group) else member
                            )
                    if leaves or not all(headings):
                        raise ValueError("reference missing group")
        if not headings:
            headings = table.locator(
                ":scope > tbody > tr:first-child:not(:has(td)) > th:visible"
            ).all_inner_texts()
        if other_heading and not headings:
            headings = scrolled_headings(table)
        if required and any([_header(n) for n in headings].count(name) != 1 for name in required):
            raise ValueError("reference_column_changed")
        if len(body) < limit:
            raise ValueError("reference has fewer rows than requested")
        result = []
        # Reconstruct logical positions from each physical row independently
        # of the navigator. The judge must not score a superscript as digits.
        pending: dict[int, tuple[int, str]] = {}
        for i, row in enumerate(body[:limit]):
            cells: list[str] = []
            blocks = row.locator(":scope > :is(th,td):visible").evaluate_all(
                """cells=>cells.map(c=>[c.innerText, c.rowSpan, c.colSpan,
                   [...c.querySelectorAll('sup')].filter(n=>n.getClientRects().length)
                    .map(n=>[n.previousSibling?.textContent,n.innerText])])"""
            )
            for plain, down, across, powers in blocks:
                while len(cells) in pending and pending[len(cells)][0] > i:
                    cells.append(pending[len(cells)][1])
                if across != 1 or not 1 <= down <= len(body) - i:
                    raise ValueError("reference merged cell")
                text = _clean(plain)
                if not cells and text.endswith("⋯"):
                    text = _reference_row_name(row, text)
                references = all(
                    re.fullmatch(r"\[[^\[\]]{1,32}\]", _clean(mark)) for _, mark in powers
                )
                if not references and re.match(r"^[+−-]?\d", text):
                    base, exponent = [_clean(s or "") for s in powers[0]]
                    if not (
                        len(powers) == 1
                        and text.replace(" ", "") == base + exponent
                        and re.fullmatch(r"[+−-]?\d+(?:\.\d+)?", base)
                        and re.fullmatch(r"[+−-]?\d{1,4}", exponent)
                    ):
                        raise ValueError("reference exponent")
                    text = base + "^" + exponent.replace("−", "-")
                if down > 1:
                    pending[len(cells)] = (i + down, text)
                cells.append(text)
            if headings and len(cells) != len(headings):
                raise ValueError("reference column count")
            fields = [
                (
                    _clean(headings[j]) if headings and _clean(headings[j]) else f"Column {j + 1}",
                    _clean(v),
                )
                for j, v in enumerate(cells)
            ]
            result.append((_digest(fields), "", ""))
        return result
    raise ValueError("no reference table")


def _panel_reference(page: Any, case: Challenge) -> str:
    panel_id = _REFERENCE_PANEL[case.key]
    tab = page.get_by_role("tab", name=case.pages[0][0], exact=True)
    selector = f"#{panel_id}:visible table:visible"
    if (
        tab.get_attribute("aria-selected") != "true"
        or tab.get_attribute("aria-controls") != panel_id
        or page.locator(selector).count() != 1
    ):
        raise ValueError("reference_tab_not_selected")
    return selector


def _passes_bound(raw: str, op: str, threshold: str, *, heading: str = "") -> bool:
    if op == "=":
        return raw == threshold
    if op == "!=":
        return raw != threshold
    if raw in {"\u2013", "\u2014"}:
        return False  # Unknown is neither positive, negative nor zero.
    if not re.fullmatch(r"[−-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?", raw):
        raise ValueError("reference_bound_format")
    x = Decimal(raw.replace(",", "").replace("−", "-"))
    if heading.casefold() == "length (mm)" and re.fullmatch(r"[0-9]+ 毫米", threshold):
        t = Decimal(threshold.split()[0])
    elif heading.casefold() == "weight g" and re.fullmatch(r"[0-9]+(?:\.[0-9]+)? kg", threshold):
        t = Decimal(threshold.removesuffix(" kg")) * 1000
    elif heading.casefold() == "volume l" and re.fullmatch(r"[0-9]+ 升", threshold):
        t = Decimal(threshold.removesuffix(" 升"))
    else:
        t = Decimal(threshold)
    return {">": x > t, ">=": x >= t, "<": x < t, "<=": x <= t}[op]


def _group_reference(page: Any, case: Challenge) -> list[tuple[str, str, str]]:
    """Reconstruct every group from the source. The key is never given to the planner."""
    from decimal import ROUND_HALF_UP

    group = case.pages[0][0]
    required = [group, case.rank_column]
    tables = []
    if case.section:
        scope = page.get_by_role("heading", name=case.section, exact=True)
        if scope.count() != 1:
            raise ValueError("reference_section_not_unique")
        # Independently reveal the named heading through ordinary scrolling.
        for _ in range(10):
            bounds = scope.bounding_box()
            if not bounds or bounds["y"] <= 440:
                break
            page.mouse.wheel(0, 520)
            page.wait_for_timeout(245)
        _painted_reference(page, scope)
    for widget in page.locator("table:visible").all():
        if case.section:
            prior = widget.locator(
                "xpath=preceding::*[self::h1 or self::h2 or self::h3 or self::h4 or self::h5 or self::h6][1]"
            )
            if prior.count() != 1 or _clean(prior.inner_text()) != case.section:
                continue
            _painted_reference(page, widget)
        records = widget.locator(":scope > :is(thead,tbody) > tr:visible")
        if records.count() < 2:
            continue
        head = [
            _clean(v)
            for v in records.first.locator(":scope > :is(th,td):visible").all_inner_texts()
        ]
        lowered = [_header(x) for x in head]
        if not all(lowered.count(_header(col)) == 1 for col in required):
            continue
        _painted_reference(page, widget)
        grid = records.evaluate_all("""rs=>rs.slice(1).map(row=>[...row.cells]
           .filter(cell=>cell.getClientRects().length).map(cell=>cell.innerText.trim()))""")
        if not 1 <= len(grid) <= 300 or any(len(row) != len(head) for row in grid):
            raise ValueError("reference_table_shape")
        group_ix, value_ix = (lowered.index(_header(heading)) for heading in required)
        indexed = [(_clean(row[group_ix]), _clean(row[value_ix])) for row in grid]
        tables.append((head[group_ix], head[value_ix], lowered, indexed))
    detail = [
        data for data in tables if not case.detail_column or _header(case.detail_column) in data[2]
    ]
    if len(detail) != 1 or len(tables) != (2 if case.audit_sections else 1):
        raise ValueError("reference_group_target")
    key, measure, _, body = detail[0]
    sources: dict[str, list[tuple[int, str]]] = {}
    for ordinal, (label, value) in enumerate(body, 1):
        if not label or not re.fullmatch(r"[0-9][0-9,]*(?:\.[0-9]+)?", value, re.ASCII):
            raise ValueError("reference_group_data")
        sources.setdefault(label, []).append((ordinal, value))
    values = {}
    for name, items in sources.items():
        total = sum((Decimal(num.replace(",", "")) for _, num in items), Decimal(0))
        values[name] = total if case.reduction == "sum" else total / len(items)
    if case.audit_sections:
        check = next(t[-1] for t in tables if t is not detail[0])
        if (
            len(check) != len(values)
            or {k: Decimal(v.replace(",", "")) for k, v in check} != values
        ):
            raise ValueError("reference_group_totals")
    result = []
    for label in sorted(values, key=values.__getitem__, reverse=case.order == "highest")[
        : case.limit
    ]:
        items = sources[label]
        answer = values[label].quantize(Decimal(".0001"), rounding=ROUND_HALF_UP)
        raw = format(answer, "f").rstrip("0").rstrip(".")
        data = [
            (key, label),
            (measure, raw),
            ("算法", "合计" if case.reduction == "sum" else "平均值"),
            ("样本数", str(len(items))),
            ("原表行号", ", ".join(str(i) for i, _ in items)),
            ("参与原值", " / ".join(v for _, v in items)),
        ]
        result.append((_digest(data), "", ""))
    if len(result) != case.limit:
        raise ValueError("reference_group_count")
    return result


def _annual_reference(tables: list[Any], names: tuple[str, ...]) -> Any:
    """Check the two predeclared airport sections independently of the selector."""
    if len(tables) != 2 or len(names) != 2:
        raise ValueError("reference_annual_sections")
    found = {}
    for table in tables:
        heading = table.locator("xpath=ancestor::section[1]").get_by_role("heading").first
        if (
            not heading.is_visible()
            or (text := _clean(heading.inner_text())) not in names
            or text in found
        ):
            raise ValueError("reference_annual_sections")
        _painted_reference(table.page, table)
        found[text] = table

    def extract(section: str, full: bool) -> dict[str, tuple[str, str]]:
        matrix = (
            found[section]
            .locator(":scope > :is(thead,tbody) > tr:visible")
            .evaluate_all(
                "rs=>rs.map(r=>[...r.cells].filter(c=>c.getClientRects().length).map(c=>c.innerText.trim()))"
            )
        )
        if len(matrix) != (41 if full else 11):
            raise ValueError("reference_airport_extent")
        cols = matrix[0]
        if len(set(cols)) != len(cols):
            raise ValueError("reference_airport_columns")
        data = {}
        codes = set()
        for row in matrix[1:]:
            label = row[cols.index("Airport")]
            if full:
                m = re.fullmatch(r"(.+) \(([A-Z]{3})\)", label)
                if not m or m[2] in codes:
                    raise ValueError("reference_airport_code")
                codes.add(m[2])
                label = m[1]
            if not label or label in data:
                raise ValueError("reference_airport_name")
            data[label] = row[cols.index("2024 Passengers")], row[cols.index("2025 Passengers")]
        return data

    complete = extract(names[0], True)
    growth = extract(names[1], False)
    if any(complete.get(label) != pair for label, pair in growth.items()):
        raise ValueError("reference_airport_history")
    return found[names[0]]


def _annual_values(
    headers: list[str], data: list[list[str]], case: Challenge
) -> list[tuple[str, str, str]]:
    """Independent integer subtraction, separate from the production number parser."""
    wanted = (case.pages[0][0], *_CHANGE_COLUMNS[case.key])
    keys = [_header(s) for s in headers]
    columns = [keys.index(_header(s)) for s in wanted]
    result = []
    seen = set()
    if case.key == "county_growth_change":
        # This source prints a regional rollup underneath the counties.
        # A published regional total must balance both population columns.
        if (
            len(data) < 5
            or any(len(row) != len(headers) for row in data)
            or _clean(data[-1][columns[0]]).casefold() != "capcog region"
            or any(
                sum(int(_clean(row[c]).replace(",", "")) for row in data[:-1])
                != int(_clean(data[-1][c]).replace(",", ""))
                for c in columns[1:]
            )
        ):
            raise ValueError("reference_region_totals")
        data = data[:-1]
    for number, row in enumerate(data, 1):
        if len(row) != len(headers):
            raise ValueError("reference_change_shape")
        entity, start, end = (_clean(row[c]) for c in columns)
        if not entity or entity.casefold() in seen:
            raise ValueError("reference_change_identity")
        seen.add(entity.casefold())
        if any(
            not re.fullmatch(r"(?:[0-9]+|[1-9][0-9]{0,2}(?:,[0-9]{3})+)", s) for s in (start, end)
        ):
            raise ValueError("reference_change_number")
        delta = int(end.replace(",", "")) - int(start.replace(",", ""))
        if delta == 0 or (delta > 0) != (case.order == "highest"):
            continue
        fields = list(zip([headers[i] for i in columns], [entity, start, end], strict=True))
        fields.extend([("净变化", str(delta)), ("原表数据行", str(number))])
        result.append((-abs(delta), number, _digest(fields)))
    if len(result) < case.limit:
        raise ValueError("reference_change_count")
    return [(digest, "", "") for _, _, digest in sorted(result)[: case.limit]]


def _platform_reference(
    table: Any, rows: list[list[str]], case: Challenge
) -> list[tuple[str, str, str]]:
    """A grouped terminal list with one dual count. Grade both possibilities."""
    layout = table.locator(":scope > :is(thead,tbody) > tr:visible").evaluate_all(
        """rs=>rs.map((r,i)=>[i,...[...r.cells].map(c=>c.tagName+":"+c.colSpan)])
         .filter(r=>r.length!==6)"""
    )
    if (
        layout != [[1, "TH:5"], [15, "TH:5"]]
        or len(rows) != 23
        or _clean(rows[1][0]).casefold() != "the 13 termini 13"
        or _clean(rows[15][0]).casefold() != "other london stations 7"
        or [_header(h) for h in rows[0]][:3] != ["station", "opened", "platforms"]
    ):
        raise ValueError("reference_table_extent")
    complete = [*rows[2:15], *rows[16:]]
    headers = list(map(_clean, rows[0]))
    if len(complete) != 20 or any(len(r) != 5 for r in complete):
        raise ValueError("reference_table_extent")
    outcomes = set()
    for option in (12, 13):
        readings = []
        for values in complete:
            count = _clean(values[2])
            if not re.fullmatch(r"[0-9]+|12 or 13", count, re.ASCII):
                raise ValueError("reference_value")
            n = option if " or " in count else int(count)
            readings.append((n, _digest(list(zip(headers, map(_clean, values), strict=True)))))
        readings.sort(key=lambda v: v[0], reverse=True)
        outcomes.add(tuple(v[1] for v in readings[: case.limit]))
    if len(outcomes) != 1:
        raise ValueError("reference_ranking_uncertain")
    return [(d, "", "") for d in outcomes.pop()]


def _section_heading(page: Any, section: str, *, allow_title: bool = False) -> Any:
    """A repeated document title must independently lead to the same table."""
    heading = page.get_by_role("heading", name=section, exact=True)
    if heading.count() == 1 and heading.is_visible():
        return heading
    if allow_title and heading.count() == 2:
        # Compare actual DOM identities in document order, independently
        # of the collector's owner/heading algorithm. Never use the
        # candidate's reported column, selected values or section.
        title, part = heading.first, heading.last
        if (
            title.is_visible()
            and part.is_visible()
            and title.evaluate("n=>n.tagName==='H1' && document.querySelectorAll('h1').length===1")
            and part.evaluate("n=>n.tagName==='H2'")
        ):
            under_title = title.locator("xpath=following::table[1]")
            under_part = part.locator("xpath=following::table[1]")
            if under_title.count() == under_part.count() == 1 and under_title.evaluate(
                "(a,b)=>a===b", under_part.element_handle()
            ):
                return part
    raise ValueError("reference_section_not_unique")


def _fleet_reference(page: Any, case: Challenge) -> list[tuple[str, str, str]]:
    # Read whole visible anchors by line. No runtime CSS, property parser,
    # number conversion, or model output enters this reference.
    title = page.locator("h1:visible").all_inner_texts()
    if title != ["Ferry Vessels"]:
        raise ValueError("reference_fleet_title")
    fields = ["YEAR BUILT", "PASSENGER CAPACITY", "VEHICLE CAPACITY", "LENGTH"]
    cards = page.locator("a:visible:has(h2)").all_inner_texts()
    if len(cards) != 15:
        raise ValueError("reference_fleet_extent")
    names = set()
    answers = []
    for card in cards:
        row = [_clean(s) for s in card.splitlines() if s.strip()]
        if len(row) != 10 or row[2::2] != fields or row[0] in names:
            raise ValueError("reference_fleet_layout")
        names.add(row[0])
        entry = dict(zip(fields, row[3::2], strict=True))
        if case.filters and (entry[fields[0]] == "-" or int(entry[fields[0]]) < 2000):
            continue
        val = entry[case.rank_column]
        if val in ("-", "- m"):
            continue
        if case.rank_column == "LENGTH":
            if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)? m", val):
                raise ValueError("reference_fleet_length")
            val = val.removesuffix(" m")
        elif not val.isdecimal():
            raise ValueError("reference_fleet_measurement")
        answers.append((Decimal(val), _digest([(title[0], row[0]), *entry.items()])))
    if len(answers) < case.limit:
        raise ValueError("reference_fleet_results")
    answers.sort(key=lambda x: x[0], reverse=case.order == "highest")
    return [(digest, "", "") for _, digest in answers[: case.limit]]


def _series_reference(page: Any, case: Challenge) -> list[tuple[str, str, str]]:
    """An independent rectangular reconstruction with predeclared axes.

    Read each table in the reference browser, check every identifier
    against the illustrated header and hash all thirteen fields per model.
    """
    fields = [
        "产品名称",
        "倍率",
        "物镜直径",
        "实际视场",
        "1000 m 处的视场",
        "出瞳直径",
        "眼点距",
        "相对亮度",
        "最近对焦距离",
        "高",
        "宽",
        "厚",
        "重量(近似值)",
    ]
    tables = page.locator("table")
    sizes = _SERIES_SHEETS[case.start]
    if tables.count() != len(sizes) or page.locator("table + table").count() != len(sizes) - 1:
        raise ValueError("reference_series_extent")
    units = {h: suffix for _, _, h, suffix, _, _ in _SERIES_GOALS + _SERIES_NEW}
    index = fields.index(case.rank_column)
    names: set[str] = set()
    answers: list[tuple[Decimal, str]] = []
    for ti, n in enumerate(sizes):
        table = tables.nth(ti)
        _painted_reference(page, table)
        body = table.locator("tr:visible")
        if (
            body.count() != len(fields)
            or [_clean(s) for s in table.locator("th:visible").all_inner_texts()] != fields
        ):
            raise ValueError("reference_series_axes")
        values = [_clean(s) for s in table.locator("td:visible").all_inner_texts()]
        if len(values) != len(fields) * n or not all(values):
            raise ValueError("reference_series_layout")
        illustrated = body.first.locator("img").evaluate_all("images=>images.map(img=>img.alt)")
        if illustrated != values[:n]:
            raise ValueError("reference_series_header")
        for j in range(n):
            entry = values[j::n]
            if entry[0].casefold() in names:
                raise ValueError("reference_duplicate_model")
            names.add(entry[0].casefold())
            m = re.fullmatch(
                r"([0-9]+(?:\.[0-9]+)?)" + re.escape(units[case.rank_column]), entry[index]
            )
            if m is None or Decimal(m[1]) <= 0:
                raise ValueError("reference_series_unit")
            pairs = list(zip(["型号", *fields[1:]], entry, strict=True))
            answers.append((Decimal(m[1]), _digest(pairs)))
    answers.sort(key=lambda entry: entry[0], reverse=case.order == "highest")
    return [(digest, "", "") for _, digest in answers[: case.limit]]


def _measurement_reference(page: Any, case: Challenge) -> list[tuple[str, str, str]]:
    """Separate browser and direct row labels. No runtime transpose or unit helpers."""
    table = page.locator("main table:visible")
    if table.count() != 1:
        raise ValueError("reference_measurement_extent")
    _painted_reference(page, table)
    headers = [_clean(s) for s in table.locator("thead th:visible").all_inner_texts()]
    names = headers[1:]
    if len(headers) != 6 or headers[0] or len(set(names)) != 5 or not all(names):
        raise ValueError("reference_measurement_columns")
    lists = page.locator("main ul:visible, main ol:visible")
    if (
        sum(
            [
                _clean(item.split(":", 1)[0])
                for item in listing.locator(":scope > li:visible").all_inner_texts()
            ]
            == [f"Lake {name}" for name in names]
            for listing in lists.all()
        )
        != 1
    ):
        raise ValueError("reference_measurement_names")
    items = [[("Lake", name)] for name in names]
    raw = table.locator(":scope > tbody > tr:visible")
    if raw.count() != 8:
        raise ValueError("reference_measurement_rows")
    for row in raw.all():
        label = _clean(row.locator(":scope > th:visible").inner_text())
        cells = row.locator(":scope > td:visible").all_inner_texts()
        for item, text in zip(items, cells, strict=True):
            item.append((label, _clean(text)))
    answers = []
    depth_check = []
    for item in items:
        fields = dict(item)
        if len(item) != len(fields) or any(not h or not v for h, v in item):
            raise ValueError("reference_measurement_duplicates")
        if case.key == "matrix_volume":
            raw_volume = fields["Volume (cu mi)"]
            if not re.fullmatch(r"[1-9][0-9]{0,2}(?:,[0-9]{3})*", raw_volume):
                raise ValueError("reference_measurement_volume")
            key = int(raw_volume.replace(",", ""))
        else:
            metres, feet = int(fields["Average depth (m)"]), int(fields["Average depth (ft)"])
            if min(metres, feet) <= 0 or abs(metres - feet * Decimal("0.3048")) >= Decimal(
                "0.6524"
            ):
                raise ValueError("reference_measurement_units")
            depth_check.append((metres, feet))
            key = metres
        answers.append((key, _digest(item)))
    if (
        len({v for v, _ in answers}) != 5
        or len({ft for _, ft in depth_check}) != len(depth_check)
        or sorted(depth_check) != sorted(depth_check, key=lambda p: p[1])
    ):
        raise ValueError("reference_measurement_order")
    answers.sort(key=lambda item: item[0], reverse=case.order == "highest")
    return [(d, "", "") for _, d in answers[: case.limit]]


def _counted_groups(rows: list[list[str]], layout: list[list[list[Any]]]) -> list[list[str]]:
    """Prove that single-cell rows are counted group headers, not observations."""
    width = len(rows[0])
    if width < 3 or len(layout) != len(rows):
        raise ValueError("reference_group_shape")
    result = [rows[0]]
    names: set[str] = set()
    left = 0
    for row, spans in zip(rows[1:], layout[1:], strict=True):
        if len(row) == 1:
            label = re.fullmatch(r"([^\d()]{2,60})\s+\(([1-9]\d{0,3})\)", _clean(row[0]))
            if not label or left or spans != [["TH", 1, width]] or label[1].casefold() in names:
                raise ValueError("reference_group_header")
            names.add(label[1].casefold())
            left = int(label[2])
        elif (
            not left
            or len(row) != width
            or len(spans) != width
            or any(cell[1:] != [1, 1] for cell in spans)
        ):
            raise ValueError("reference_group_row")
        else:
            result.append(row)
            left -= 1
    if left or not names:
        raise ValueError("reference_group_count")
    return result


def _published_lens_count(page: Any) -> int:
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    table = page.locator("table:visible")
    caption = table.locator(":scope > caption")
    if table.count() != 1 or caption.count() != 1:
        raise ValueError("reference_missing_column")
    total = re.fullmatch(
        r"([1-9][0-9]{1,3}) of \1 lenses shown, with key specifications\.",
        _clean(caption.inner_text()),
    )
    if not total or not 51 <= int(total[1]) <= 1024:
        raise ValueError("reference_table_extent")
    count = int(total[1])
    rows = table.locator(":scope > tbody > tr:visible")
    try:
        rows.nth(count - 1).wait_for(state="visible", timeout=5000)
    except PlaywrightTimeout as exc:
        raise ValueError("reference_rows_not_revealed") from exc
    if (
        rows.count() != count
        or table.locator(":scope > tbody > tr").count() != count
        or not rows.evaluate_all(
            "rs=>rs.every(r=>r.cells.length===8 && [...r.cells].every(c=>c.rowSpan===1&&c.colSpan===1&&c.getClientRects().length))"
        )
        or _clean(caption.inner_text()) != total[0]
    ):
        raise ValueError("reference_table_extent")
    return count


def _paired_table_reference(matches: list[Any]) -> Any:
    """Recognize a scroll header independently, never by ignoring an empty table."""
    if len(matches) != 2:
        raise ValueError("reference_target_not_unique")
    header, data = matches
    if (
        header.locator(":scope > tbody, :scope > tfoot").count()
        or header.locator(":scope > thead > tr").count() != 1
        or header.get_attribute("id")
        or data.locator(":scope > tbody").count() != 1
    ):
        raise ValueError("reference_target_not_unique")
    heads = header.locator(":scope > thead > tr > th:visible")
    ids = set(heads.evaluate_all("""hs=>hs.map(h=>h.getAttribute("aria-controls"))"""))
    table_id = data.get_attribute("id")
    if (
        not table_id
        or ids != {table_id}
        or (
            list(map(_clean, heads.all_inner_texts()))
            != list(map(_clean, data.locator(":scope > thead > tr > th").all_inner_texts()))
        )
    ):
        raise ValueError("reference_replica_different")
    container = data.locator("xpath=ancestor::div[@id][1]")
    rows = data.locator(":scope > tbody > tr")
    count = rows.count()
    if (
        not count
        or data.locator(":scope > tbody > tr:visible").count() != count
        or container.get_attribute("id") != table_id + "_wrapper"
        or container.locator("table").count() != 2
        or header.locator("xpath=ancestor::div[@id][1]").get_attribute("id")
        != table_id + "_wrapper"
        or _clean(container.locator("[role=status]:visible").inner_text())
        != f"Showing 1 to {count} of {count} entries"
        or container.locator("input[type=search]").input_value()
    ):
        raise ValueError("reference_table_extent")
    return data


def _ranked_reference(page: Any, case: Challenge) -> list[tuple[str, str, str]]:
    fixed_heading = None
    if case in PUBLIC_MEASUREMENTS:
        return _measurement_reference(page, case)
    if case.start in _SERIES_SHEETS:
        return _series_reference(page, case)
    if case.start == _FLEET_URL:
        return _fleet_reference(page, case)
    if case.reduction:
        return _group_reference(page, case)
    # Independent of the runtime's row observation, number parser and sort.
    # The benchmark columns are numbers or US dollar amounts.
    # Count only a table's own rows, not descendants of a one-cell wrapper.
    if case in TAB_TABLES:
        table = page.locator(_panel_reference(page, case))
    elif case in NAMED_TABLES:
        table = page.locator(_NAMED_REFERENCE[case.key])
        if table.count() != 1:
            raise ValueError("reference_target_not_unique")
    elif case in _ALL_RANKED:
        # Independent answer key with predeclared headings. The agent has
        # no access to the key, order of tables, or the reference browser.
        matches = []
        candidates = page.locator("table:visible")
        if case.section:
            heading = _section_heading(
                page, case.section, allow_title=case in PUBLIC_MONTHLY_GOALS + _PAIR_SOURCES
            )
            if (
                case
                in PUBLIC_SECTION_RECOMMENDATIONS
                + PUBLIC_OBJECT_COUNTS
                + PUBLIC_TRAVEL_GOALS
                + PUBLIC_MONTHLY_GOALS
                + _PORTABLE_CASES
                + PUBLIC_LANDMARKS
                + _PAIR_SOURCES
            ):
                # The public guide may place headings and tables directly
                # in the article. Check the adjacent heading in both directions.
                candidates = heading.locator("xpath=following::table[1]")
                back = candidates.locator(
                    "xpath=preceding::*[self::h1 or self::h2 or self::h3 or self::h4 or self::h5 or self::h6][1]"
                )
                if (
                    candidates.count() != 1
                    or not candidates.is_visible()
                    or back.count() != 1
                    or not back.is_visible()
                    or _clean(back.inner_text()).casefold() != case.section.casefold()
                ):
                    raise ValueError("reference_section_table_changed")
            else:
                candidates = heading.locator("xpath=ancestor::section[1]").locator("table:visible")
        for candidate in candidates.all():
            first = candidate.locator(":scope > :is(thead,tbody) > tr:visible").first
            if not first.count():
                continue
            headings = [
                _header(s) for s in first.locator(":scope > :is(th,td):visible").all_inner_texts()
            ]
            if case.key == "tripod_directory":
                if headings == ["", "leg", "", "height(cm)", ""]:
                    matches.append(candidate)
                continue
            if case.start in _SPEC_GRIDS:
                width, axis = _SPEC_GRIDS[case.start]
                if headings[:1] == [axis] and len(headings) == 1 + width:
                    # A single-row store badge can have a blank corner
                    # and the same width. Check the actual row axis, never
                    # a name in a product cell. Reject duplicate grids.
                    labels = candidate.locator(
                        ":scope > :is(thead,tbody) > tr:visible > :is(td,th):first-child:visible"
                    ).all_inner_texts()
                    if (
                        len(labels) >= 3
                        and [_header(s) for s in labels[1:]].count(_header(case.rank_column)) == 1
                    ):
                        matches.append(candidate)
                continue
            if case.key == "month_daylight":
                if headings == [
                    "metric",
                    "jan",
                    "feb",
                    "mar",
                    "apr",
                    "may",
                    "jun",
                    "jul",
                    "aug",
                    "sep",
                    "oct",
                    "nov",
                    "dec",
                ]:
                    matches.append(candidate)
                continue
            needed = (
                _RATIO_INPUTS.get(case.key) or _CHANGE_COLUMNS.get(case.key) or (case.rank_column,)
            )
            required = (case.pages[0][0], *needed)
            if all(headings.count(_header(s)) == 1 for s in required):
                matches.append(candidate)
        if case.audit_sections:
            table = _annual_reference(matches, case.audit_sections)
        elif (
            case in PUBLIC_PRODUCT_GOALS
            and matches
            and candidates.count() == 2
            and not candidates.first.locator(":scope > tbody").count()
        ):
            # A sizing header in the data grid may have zero height.
            # Take labels only from the painted header, never from the
            # invisible copy. Require the two structures to correspond.
            replicas = candidates.all()
            table = _paired_table_reference(replicas)
            _painted_reference(page, replicas[0])
            fixed_heading = (
                replicas[0].locator(":scope > thead > tr:visible > th:visible").all_inner_texts()
            )
            needed = (case.pages[0][0], case.rank_column)
            if any([_header(v) for v in fixed_heading].count(_header(k)) != 1 for k in needed):
                raise ValueError("reference_replica_different")
        else:
            if len(matches) != 1:
                raise ValueError("reference_target_not_unique")
            table = matches[0]
    else:
        table = page.locator("table:visible:has(> tbody > tr:nth-child(2))").first
    _painted_reference(page, table)
    selector = (
        ":scope > tbody > tr:visible" if fixed_heading else ":scope > :is(thead,tbody) > tr:visible"
    )
    rows = table.locator(selector).evaluate_all(
        """rs=>rs.map(r=>[...r.cells].filter(c=>c.getClientRects().length)
                  .map(c=>(c.innerText||'').trim()))"""
    )
    if fixed_heading:
        rows.insert(0, fixed_heading)
    if not 2 <= len(rows) <= (1025 if case in PUBLIC_RECOMMENDATIONS + PUBLIC_CHAT_CASES else 301):
        raise ValueError("reference_table_extent")
    if case.key == "tripod_directory":
        spans = table.locator(":scope > :is(thead,tbody) > tr:visible").evaluate_all(
            """rs=>rs.map(r=>[...r.cells].filter(c=>c.getClientRects().length)
                      .map(c=>[c.rowSpan,c.colSpan]))"""
        )
        if (
            len(rows) < 3
            or spans[0] != [[1, 1], [1, 4], [1, 2], [1, 4], [1, 4]]
            or any(row != [[1, 1]] * 15 for row in spans[1:])
            or len(rows[1]) != 15
        ):
            raise ValueError("reference_photo_layout")
        top, leaves = rows[:2]
        header = list(leaves)
        for i in range(1, 5):
            header[i] = f"{top[1]} · {leaves[i]}"
        for i in range(7, 11):
            header[i] = f"{top[3]} · {leaves[i]}"
        rows = [header, *rows[2:]]
    if case.key == "audit_satellites":
        # Two independent two-column unit groups. Check visible geometry
        # against the published layout before binding any row to a heading.
        spans = table.locator(":scope > thead > tr:visible").evaluate_all(
            """rs=>rs.map(r=>[...r.cells].map(c=>[c.rowSpan,c.colSpan]))"""
        )
        if (
            spans != [[[2, 1], [1, 2], [1, 2], *([[2, 1]] * 5)], [[1, 1]] * 4]
            or len(rows) != 10
            or len(rows[0]) != 8
            or len(rows[1]) != 4
            or any(len(row) != 10 for row in rows[2:])
        ):
            raise ValueError("reference_planet_columns")
        top, units = rows[:2]
        rows = [
            [top[0], *(f"{top[1 + i // 2]} · {unit}" for i, unit in enumerate(units)), *top[3:]],
            *rows[2:],
        ]
    if case.key == "coasters_new":
        markers = table.locator(":scope > tbody > tr:visible").evaluate_all(
            """rs=>rs.map(r=>[...r.cells].map(c=>[c.rowSpan,c.colSpan]))"""
        )
        if [_header(k) for k in rows[0]] != [
            "coaster",
            "park",
            "country",
            "height",
            "opened",
            "thrill",
            "rank",
        ] or len(markers) != len(rows) - 1:
            raise ValueError("reference_status_header")
        for row, layout in zip(rows[1:], markers, strict=True):
            if (
                len(row) == 6
                and layout == [[1, 1]] * 5 + [[1, 2]]
                and row[-1] == "Not in the catalogue yet"
            ):
                row.append(row[-1])
            elif layout != [[1, 1]] * 7:
                raise ValueError("reference_status_layout")
    if case.start in _SPEC_GRIDS:
        # Reconstruct *every* cell independently of the live extractor.
        # Only the top-left label changes. Count columns before transposing.
        n, axis = _SPEC_GRIDS[case.start]
        if (
            not rows
            or any(len(row) != n + 1 for row in rows)
            or rows[0][0].casefold() != axis
            or len({_header(c) for c in rows[0][1:]}) != n
        ):
            raise ValueError("reference_comparison_grid_changed")
        columns = ["Model", *(r[0] for r in rows[1:])]
        rows = [columns, *[[r[i] for r in rows] for i in range(1, n + 1)]]
    if case.key == "month_daylight":
        # Independent reference. The agreed comparison axis is the 12 months
        # of one year. Rebuild the full column of each selected month.
        if (
            len(rows) != 9
            or any(len(row) != 13 for row in rows)
            or rows[0][0].casefold() != "metric"
        ):
            raise ValueError("reference_month_grid_changed")
        rows[0][0] = "Month"
        rows = [list(group) for group in zip(*rows, strict=True)]
    if case.key == "rail_platforms":
        return _platform_reference(table, rows, case)
    header = [_clean(v) or f"Column {i + 1}" for i, v in enumerate(rows[0])]
    if case.key in _RATIO_INPUTS:
        if any(len(row) == 1 for row in rows[1:]):
            layout = table.locator(":scope > :is(thead,tbody) > tr:visible").evaluate_all(
                """rs=>rs.map(r=>[...r.cells].filter(c=>c.getClientRects().length)
                      .map(c=>[c.tagName,c.rowSpan,c.colSpan]))"""
            )
            rows = _counted_groups(rows, layout)
        return _ratio_reference(header, rows[1:], case)
    if case in ANNUAL_CHANGES:
        return _annual_values(header, rows[1:], case)
    # CSS text-transform can uppercase a heading. Resolve the requested
    # name without case, but hash the observed headings and values verbatim.
    keys = [label.casefold() for label in header]
    if case in _ALL_RANKED:
        keys = [_header(v) for v in header]
    if case.filter_column and keys.count(case.filter_column.casefold()) != 1:
        raise ValueError("reference_missing_filter_column")
    if case.rank_column and keys.count(case.rank_column.casefold()) != 1:
        raise ValueError("reference_missing_column")
    index = keys.index(case.rank_column.casefold()) if case.rank_column else -1
    condition = keys.index(case.filter_column.casefold()) if case.filter_column else -1
    tests = []
    for label, comparison, threshold in case.filters:
        if keys.count(label.casefold()) != 1:
            raise ValueError("reference_missing_filter_column")
        tests.append((keys.index(label.casefold()), comparison, threshold))
    answers: list[tuple[Decimal, str]] = []
    equivalent_diameters: list[Decimal] = []
    if case.key == "pick_lenses" and _published_lens_count(page) != len(rows) - 1:
        raise ValueError("reference_table_extent")
    if case.key == "pick_books":
        data = [row for row in rows[1:] if any(_clean(v) for v in row)]
        if [_clean(row[0]) for row in data] != [str(i) for i in range(1, 101)]:
            raise ValueError("reference_pick_coverage")
        rows = [rows[0], *data]
    for row in rows[1:]:
        fields = list(zip(header, [_clean(v) for v in row], strict=True))
        if case.filter_column and fields[condition][1] != case.filter_value:
            continue
        # Independent numeric reference for these cases. Do not use the runtime's
        # selector, comparison grammar or decimal/unit code to generate the key.
        if not all(
            [_passes_bound(fields[c][1], op, s, heading=fields[c][0]) for c, op, s in tests]
        ):
            continue
        if not case.rank_column:
            answers.append((Decimal(len(answers)), _digest(fields)))
            continue
        raw = fields[index][1]
        if (case.key == "field_station_lift" and raw == "not published") or (
            case.key == "field_tent_budget" and raw == "Not published"
        ):
            continue  # Unpriced and unpublished are not zero. Keep the source digest for every ranked row.
        if case in PUBLIC_KNOWN_YEARS and raw in ("", "–", "—"):
            continue
        if (
            case in PUBLIC_LANDMARKS
            and case.rank_column.casefold()
            in {"opened", "established", "year established", "year created"}
            and raw in ("", "–", "—")
        ):
            raise ValueError("reference_year_missing")
        if case.key not in _ELAPSED_CASES and raw in {"\u2013", "\u2014"}:
            if case in _CHECK_SOURCES:
                raise ValueError("reference_incomplete_ranking")
            continue  # Explicit no-value symbols, not zero or a negative sign.
        if case in PUBLIC_LANDMARKS and case.rank_column.casefold() in {
            "year established",
            "year created",
            "opened",
            "established",
        }:
            # Grade the printed designation independently. Use the year that
            # explicitly names the requested object, not a min/max envelope.
            if case.key == "parks_province" and (
                dates := re.fullmatch(r"[0-9]{4} \(Reserve\)/([0-9]{4}) \(Park\)", raw)
            ):
                number = Decimal(dates[1])
            elif re.fullmatch(r"[12][0-9]{3}", raw):
                number = Decimal(raw)
            else:
                raise ValueError("reference_year")
        elif case in PUBLIC_PRODUCT_GOALS:
            if case.key == "grip_fit" and raw == "-":
                axes = ["length (mm)", "width (mm)", "height (mm)"]
                if any(keys.count(k) != 1 or fields[keys.index(k)][1] != "-" for k in axes):
                    raise ValueError("reference_incomplete_dimensions")
                continue
            # Compare the manufacturer's grams to the decimal-ounce display
            # independently, without feeding any values or unit hints to the planner.
            reading = re.fullmatch(
                {
                    "stove_fit": r"([1-9]\d*) g \((\d+\.\d) oz\)",
                    "pole_fit": r"([1-9]\d*) \(\d+(?:-\d+)? cm\)",
                    "camera_fit": r"([1-9]\d*(?:\.\d+)?) g",
                }.get(case.key, r"([1-9]\d*(?:\.\d+)?)"),
                raw,
                re.ASCII,
            )
            if not reading:
                raise ValueError("reference_product_measure")
            number = Decimal(reading[1])
            if case.key == "stove_fit" and abs(
                Decimal(reading[2]) - number / Decimal("28.349523125")
            ) > Decimal("0.05"):
                raise ValueError("reference_product_disagreement")
        elif case.key == "scope_light":
            if not re.fullmatch(r"[1-9][0-9]* mm", raw, re.ASCII):
                raise ValueError("reference_aperture")
            number = Decimal(raw[:-3])
        elif case.key in {"scope_directory", "scope_carry_zh"}:
            if not re.fullmatch(r"\d+(?:\.\d+)? lb", raw, re.ASCII):
                raise ValueError("reference_pounds")
            number = Decimal(raw[:-3])
        elif case in PUBLIC_MEASURED_PICKS:
            number = _pick_measure(
                "pick_packs" if case.rank_column == "Weight g" else "pick_space", raw
            )
        elif case in PUBLIC_PICKS:
            number = _pick_measure(case.key, raw)
        elif case.key in _ELAPSED_CASES:
            number = _elapsed_reference(raw)
        elif case.rank_column == "Due":
            if not raw.startswith("$"):
                raise ValueError("reference_unit")
            number = Decimal(raw[1:])
        elif case.key == "movie_worldwide":
            if not re.fullmatch(r"\$(?:[0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)", raw):
                raise ValueError("reference_currency")
            number = Decimal(raw[1:].replace(",", ""))
        elif case.key == "port_volume":
            volume = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)M TEU", raw)
            if not volume:
                raise ValueError("reference_teu")
            number = Decimal(volume[1]) * 1_000_000
        elif case.start == _PORTABLE_ANSI and case.rank_column == "Price":
            if not re.fullmatch(r"\$[0-9]+\.[0-9]{2}", raw):
                raise ValueError("reference_projector_price")
            number = Decimal(raw[1:])
        elif (case.start, case.rank_column) in _PORTABLE_UNITS:
            number = _portable_value(raw, _PORTABLE_UNITS[case.start, case.rank_column])
        elif case.key.removeprefix("chat_") in _EQUIPMENT_KEYS:
            # These two spellings both denote minutes on the comparison
            # page. No conversion or re-parsing of the displayed text.
            suffix = {
                "SRAM": " KB",
                "Flash Memory": " KB",
                "Clock Speed": " MHz",
                "Load": " kg",
                "Battery": " mAh",
                "Battery Capacity": " mAh",
                "Peak Brightness": " nits",
                "Weight": "g",
                "Refresh Rate": "Hz",
                "Takeoff Weight": "g",
                "Charging Time": " (?:mins|minutes)",
            }.get(case.rank_column, "")
            watch = {
                _STRAP_SPECS: (r"g \(without strap\)", "mAh"),
                _BALANCE_SPECS: ("g", " mAh"),
                _TRAIL_SPECS: (" grams", " mAh"),
            }.get(case.start)
            if watch:
                suffix = watch[int(case.rank_column == "Battery capacity")]
            amount = re.fullmatch(
                (r"([0-9]+(?:\.[0-9]+)?)" if watch else r"([0-9]+)") + suffix, raw, re.ASCII
            )
            if not amount:
                raise ValueError("reference_equipment_unit")
            number = Decimal(amount[1])
        elif case.key == "field_scope_size" and "×" in raw:
            # Exclude compound apertures from the simple reference only
            # after checking that *neither* printed diameter can qualify.
            pair = re.fullmatch(r"([0-9]+\.[0-9]+)×[2-9] \(equivalent to ([0-9]+\.[0-9]+) m\)", raw)
            if not pair:
                raise ValueError("reference_aperture")
            equivalent_diameters.extend([Decimal(pair[1]), Decimal(pair[2])])
            continue
        elif case.key in {"field_gallery_space", "transfer_gallery_space"}:
            # The first number is area in m², the parenthesized value
            # is another display of it. Both strings enter the row hash.
            area = re.fullmatch(
                r"(\d{1,3}(?:,\d{3})*|\d+) \((?:\d{1,3}(?:,\d{3})*|\d+)\)", raw, re.ASCII
            )
            if not area:
                raise ValueError("reference_area_display")
            number = Decimal(area[1].replace(",", ""))
        elif case.key == "field_tent_budget":
            price = re.fullmatch(
                r"\$(\d{1,3}(?:,\d{3})*|\d+)\.(\d{2})(?:\[[1-9][0-9]?\])?", raw, re.ASCII
            )
            if not price:
                raise ValueError("reference_list_price")
            number = Decimal(price[1].replace(",", "") + "." + price[2])
        elif case.key == "field_waterfalls":
            if not re.fullmatch(r"[1-9][0-9]{0,2}(?:,[0-9]{3})?′", raw):
                raise ValueError("reference_vertical_feet")
            number = Decimal(raw[:-1].replace(",", ""))
        elif case.key == "field_backcountry":
            if not re.fullmatch(r"[1-9][0-9]{0,2}(?:,[0-9]{3})? feet", raw):
                raise ValueError("reference_elevation_feet")
            number = Decimal(raw.removesuffix(" feet").replace(",", ""))
        elif case.key in {"carry_choice", "field_optics"}:
            if not re.fullmatch(r"[0-9]+g", raw):
                raise ValueError("reference_grams")
            number = Decimal(raw[:-1])
        elif case.key.removeprefix("chat_") in {"coast_choice", "coast_choice_site"}:
            # The source marks some lake areas as estimates. Retain the exact
            # source string for grading. Only use the displayed integer as key.
            if not re.fullmatch(r"~?[0-9]{1,3}(?:,[0-9]{3})*", raw):
                raise ValueError("reference_area")
            number = Decimal(raw.removeprefix("~").replace(",", ""))
        elif case.key == "fast_coasters":
            # This source presents miles per hour first, then rounded km/h.
            # Compute the order only from the first value, but hash the
            # entire field above, including its secondary representation.
            speed = re.fullmatch(r"(\d+(?:\.\d+)?) mph \(\d+ km/h\)", raw, re.ASCII)
            if speed is None:
                raise ValueError("reference_unit")
            number = Decimal(speed[1])
        elif case.key.removeprefix("chat_") in {"ride_choice", "ride_choice_site"}:
            speed = re.fullmatch(r"(\d+(?:\.\d+)?) mph", raw, re.ASCII)
            if not speed:
                raise ValueError("reference_unit")
            number = Decimal(speed[1])
        elif (
            case in PUBLIC_MONTHLY_GOALS
            or case.key.removeprefix("check_").removeprefix("talk_") == "pair_france_days_left"
        ):
            # Read precisely the published measure in these tables. Retain
            # all other columns, punctuation and secondary units in the hash.
            pattern = {
                "month_tokyo_days": r"(\d+(?:\.\d+)?)",
                "month_paris_days": r"(\d+(?:\.\d+)?) days",
                "pair_france_days_left": r"(\d+(?:\.\d+)?) days",
                "month_london_rain": r"(\d+(?:\.\d+)?)",
                "month_tokyo_rain": r"(\d+(?:\.\d+)?) mm",
                "month_lisbon_high": r"(-?\d+(?:\.\d+)?) ?°C \(-?\d+(?:\.\d+)? ?°F\)",
                "month_tokyo_low": r"(-?\d+(?:\.\d+)?) ?°C \(-?\d+(?:\.\d+)? ?°F\)",
                "month_daylight": r"(\d+(?:\.\d+)?) h",
            }
            unit_key = case.key.removeprefix("check_").removeprefix("talk_")
            numeric = re.fullmatch(pattern[unit_key], raw, re.ASCII)
            if not numeric:
                raise ValueError("reference_month_unit")
            number = Decimal(numeric[1])
        elif (
            case in _PAIR_SOURCES
            and case.key.removeprefix("talk_").rpartition("_")[0] == "site_pair_peaks"
        ):
            height = re.fullmatch(r"((?:[0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)(?:\.[0-9]+)?) m", raw)
            if not height:
                raise ValueError("reference_unit")
            number = Decimal(height[1].replace(",", ""))
        elif case.start == _YACHT_URL and case.rank_column == "LENGTH":
            metres = re.fullmatch(r"(\d+\.\d{2}) m", raw, re.ASCII)
            if not metres:
                raise ValueError("reference_yacht_measurement")
            number = Decimal(metres[1])
        elif case.key == "bridge_gap":
            span = re.fullmatch(r"([0-9]{1,3}(?:,[0-9]{3})*|[0-9]+) ?ft", raw, re.ASCII)
            if not span:
                raise ValueError("reference_feet")
            number = Decimal(span[1].replace(",", ""))
        elif case.key == "park_world":
            sqkm = re.fullmatch(r"([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?) km²", raw)
            if sqkm is None:
                raise ValueError("reference_area")
            number = Decimal(sqkm[1].replace(",", ""))
        elif case.start == _SPAN_PAGE and case.rank_column == "Main span":
            match_span = re.fullmatch(r"([0-9]{1,3}(?:,[0-9]{3})*) m", raw)
            if not match_span:
                raise ValueError("reference_span")
            number = Decimal(match_span[1].replace(",", ""))
        elif case.key == "nation_coastline":
            if not re.fullmatch(r"(?:\d{1,3}(?:,\d{3})*|\d+)(?:\.\d+)? km", raw, re.ASCII):
                raise ValueError("reference_distance")
            number = Decimal(raw[:-3].replace(",", ""))
        elif case.key == "river_lengths":
            if not re.fullmatch(r"\d{1,3}(?: \d{3})+|\d+", raw, re.ASCII):
                raise ValueError("reference_distance")
            number = Decimal(raw.replace(" ", ""))
        elif case in _ALL_RANKED:
            digits, _, magnitude = raw.partition(" ")
            if not re.fullmatch(r"-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?", digits, re.ASCII):
                raise ValueError("reference_value")
            # Apply only the independently observed units used by this set.
            scale = {"": 1, "million": 1_000_000}
            if magnitude not in scale:
                raise ValueError("reference_unit")
            number = Decimal(digits.replace(",", "")) * scale[magnitude]
        else:
            number = Decimal(int(raw.replace(",", "").replace("−", "-")))
        if not number.is_finite():
            raise ValueError("reference_value")
        if case in _PAIR_SOURCES or case in LINKED_DETAILS:
            col = keys.index(_header(case.pages[0][0]))
            selected_fields = [fields[col], fields[index]]
            base, _, side = case.key.rpartition("_")
            if base in _PAIR_EVIDENCE and side in ("left", "right"):
                supplement = _PAIR_EVIDENCE[base][int(side == "right")]
                for raw_field in supplement:
                    if not raw_field:
                        selected_fields.append(("—", "—"))
                    else:
                        if keys.count(raw_field.casefold()) != 1:
                            raise ValueError("reference_missing_supplement")
                        selected_fields.append(fields[keys.index(raw_field.casefold())])
            key = json.dumps(selected_fields, ensure_ascii=False)
        else:
            key = _digest(fields)
        answers.append((number, key))
    if case.page_count > 1:
        # Return the entire reference page, including any ties. Keep
        # the numeric key private until the global rank is established.
        return [(key, str(number), "") for number, key in answers]
    answers.sort(key=lambda pair: pair[0], reverse=case.order == "highest")
    if equivalent_diameters and (
        case.order != "highest"
        or len(answers) < case.limit
        or max(equivalent_diameters) >= answers[case.limit - 1][0]
    ):
        raise ValueError("reference_uncertain_aperture")
    if len(answers) < case.limit:
        raise ValueError("reference_numeric_count")
    keep = answers if case in _CHECK_SOURCES else answers[: case.limit]
    return [(key, "", "") for _, key in keep]


def _open_reference_groups(page: Any, case: Challenge) -> None:
    """Exercise prescribed native controls in a sealed, scriptless reference page."""
    tree = page.get_by_role("navigation", name="Navigation", exact=True)
    for title, relative in case.reading_groups:
        if not relative:
            # A visibly labelled checkbox can expand a section without
            # navigating to a parent article. Require a one-to-one binding.
            label = (
                page.get_by_role("main")
                .locator("nav li > label[for]:visible")
                .filter(has_text=re.compile("^\\s*" + re.escape(title) + "\\s*$"))
            )
            if label.count() != 1 or not label.evaluate("""l=>l.control?.type==='checkbox' &&
                !l.control.checked&&!l.control.form&&l.control.nextElementSibling===l&&
                !!l.id&&l.nextElementSibling?.tagName==='NAV'&&
                l.nextElementSibling.getAttribute('aria-labelledby')===l.id"""):
                raise ValueError("reference_toggle_changed")
            label.click(timeout=2500)
            page.wait_for_timeout(500)
            if page.url != case.start or not label.evaluate(
                "l=>l.control.checked&&l.nextElementSibling.getClientRects().length>0"
            ):
                raise ValueError("reference_toggle_failed")
            continue
        if tree.count() != 1 or not tree.is_visible():
            raise ValueError("reference_navigation_changed")
        link = tree.get_by_role("link", name=title, exact=True)
        if (
            link.count() != 1
            or not link.is_visible()
            or link.evaluate("n=>n.href") != _reference_url(case, relative)
        ):
            raise ValueError("reference_group_changed")
        switch = link.locator(
            "xpath=following-sibling::*[1][self::label] | following-sibling::*[1][self::details]/summary"
        )
        if switch.count() != 1:
            raise ValueError("reference_toggle_changed")
        hit = switch if switch.is_visible() else switch.locator(":scope > span[role=presentation]")
        if (
            hit.count() != 1
            or not hit.is_visible()
            or not switch.evaluate(
                """n=>n.matches('label') ? n.control?.type==='checkbox'&&!n.control.checked&&!n.control.form :
                n.matches('summary')&&!n.parentElement.open"""
            )
        ):
            raise ValueError("reference_toggle_changed")
        hit.click(timeout=2500)
        page.wait_for_timeout(400)
        if page.url != case.start or not switch.evaluate(
            "n=>n.matches('label') ? n.control.checked : n.parentElement.open"
        ):
            raise ValueError("reference_toggle_failed")


def _landing_title(page: Any, expected: str) -> str:
    """Bind the first visible H1 to the predeclared landing title.

    Use its rendered spelling when CSS alone changed its case. Never
    substitute a later H1, a link, or an alternative answer.
    """
    titles = page.get_by_role("main").locator("h1:visible")
    if not 1 <= titles.count() <= 12:
        raise ValueError("reference_topic_title")
    visible = [
        re.sub(r"(?:[¶§\uf0c1]| #)$", "", _clean(t)).strip() for t in titles.all_inner_texts()
    ]
    if sum(t.casefold() == expected.casefold() for t in visible) != 1:
        raise ValueError("reference_topic_title")
    actual = visible[0]
    if actual != expected:
        raw, style = titles.first.evaluate("h=>[h.textContent,getComputedStyle(h).textTransform]")
        if (
            _clean(raw) != expected
            or style not in ("uppercase", "lowercase", "capitalize")
            or actual.casefold() != expected.casefold()
        ):
            raise ValueError("reference_topic_title")
    return actual


def _manual_heading(page: Any, case: Challenge) -> str:
    selector, _ = _DEFAULT_TABLES[case.key]
    title = page.locator(selector + ":visible").first
    if not title.count() or page.url != case.start:
        raise ValueError("reference_table_location")
    shown = _clean(title.inner_text()).removeprefix("# ")
    if shown != case.reading_labels[0]:
        raise ValueError("reference_table_title")
    return shown


def _tabular_parameter_reference(
    page: Any, case: Challenge, topic: str
) -> list[tuple[str, str, str]]:
    heading = _manual_heading(page, case)
    _, key = _DEFAULT_TABLES[case.key]
    columns = (
        [key, "说明", "类型", "默认值", "版本", "全局配置"]
        if key == "参数"
        else [key, "Type", "Default", "Description"]
    )
    expected = dict((anchor, value) for value, anchor in case.number_values)
    # Locate exactly the predefined parameter in a NEW browser, without
    # using candidate URLs, fields, or row indices from the model.
    rows = page.locator("table:visible tr:visible").evaluate_all(
        """(nodes,[k,count])=>nodes.filter(tr=>
      tr.cells.length===count&&tr.cells[0].innerText.trim()===k&&
      Array.from(tr.cells).every(td=>td.colSpan===1&&td.rowSpan===1&&td.offsetWidth>0&&td.offsetHeight>0))
      .map(tr=>[Array.from(tr.closest('table').rows[0].cells,c=>c.innerText.trim()),Array.from(tr.cells,c=>c.innerText.trim())])""",
        [topic, len(columns)],
    )
    if len(rows) != 1 or rows[0][0] != columns:
        raise ValueError("reference_table_row")
    if key == "参数":
        name, description, form, number, version, config = map(_clean, rows[0][1])
        if version or config != "×":
            raise ValueError("reference_table_qualifiers")
        label = "默认值"
    else:
        name, form, number, description = map(_clean, rows[0][1])
        label = "Default"
    if not description or form.lower() != "number" or number != expected.get(name) or name != topic:
        raise ValueError("reference_table_default")
    return [
        (
            _digest(
                [
                    ("目录条目", heading),
                    ("页面标题", heading),
                    ("原文数值", number),
                    ("原文依据", " │ ".join((name, label, number, description))),
                ]
            ),
            "",
            "",
        )
    ]


# This is a separate version of the original exact-URL exercise.
# The independent reference must see both prescribed links and the
# permanent moves before visiting the two predeclared destinations.
def _permanent_link(case: Challenge, suffix: str) -> str:
    if case.key != "sections_permanent":
        return ""
    original = {
        "data-cleaning": "https://wesmckinney.com/book/data-cleaning.html",
        "plotting-and-visualization": "https://wesmckinney.com/book/plotting-and-visualization.html",
    }.get(suffix)
    if not original or original.removesuffix(".html") != _reference_url(case, suffix):
        raise ValueError("reference_move_not_registered")
    return original


def _verify_chapter_moves(context: Any, case: Challenge) -> int:
    from runtime.safety.auth.url_guard import check_url

    verified = 0
    for _, suffix in case.pages:
        original = _permanent_link(case, suffix)
        if not original:
            continue
        if not check_url(original).allow:
            raise ValueError("reference_origin_rejected")
        # Inspect a single response. The destination to read is fixed
        # independently in the exercise and is never taken from a header.
        reply = context.request.get(original, max_redirects=0, timeout=24000)
        try:
            if (
                reply.url != original
                or reply.status != 308
                or reply.headers.get("location") != urlsplit(_reference_url(case, suffix)).path
                or "attachment" in reply.headers.get("content-disposition", "").lower()
            ):
                raise ValueError("reference_move_changed")
        finally:
            reply.dispose()
        verified += 1
    return verified


def _document_links(page: Any, case: Challenge) -> dict[str, str]:
    """Look up the fixed, independent URL key for every requested topic."""
    if case.key in _DEFAULT_TABLES:
        return {page.url: _manual_heading(page, case)}
    scope = page.get_by_role("main")
    if case.reading_menu:
        # This reference index is a named, standalone menu. Never search
        # arbitrary sidebar links when a different index goes missing.
        if scope.count() != 1 or scope.locator("li a[href]:visible").count():
            raise ValueError("reference_index_changed")
        scope = page.get_by_role("navigation", name=case.reading_menu, exact=True)
        if scope.count() != 1 or not scope.is_visible():
            raise ValueError("reference_menu_unavailable")
    links = scope.locator("li a[href]:visible")
    if case in _FRESH_GUIDES + PUBLIC_STUDY + PUBLIC_SECTIONS + PUBLIC_NUMBERS:
        # Accept visible landing-page references and visible manual navigation,
        # requiring the predeclared title and URL together, not a fuzzy match.
        links = page.locator(":is(main,[role=main],nav,aside,[role=navigation]) a[href]:visible")
    items = links.evaluate_all("as=>as.map(a=>[a.href,a.innerText])")
    labels = {}
    for ordinal, (_, suffix) in enumerate(case.pages):
        url = _reference_url(case, suffix)
        link = _permanent_link(case, suffix) or url
        matches = {_clean(label) for addr, label in items if addr == link and _clean(label)}
        if link == url and case in PUBLIC_SECTIONS and case.reading_labels:
            # The manifest already fixes each absolute page URL and exact
            # heading. The reference can recognize a chapter's own fragment
            # or an annotated list delimiter without choosing a new URL.
            title = case.reading_labels[ordinal]
            anchor = url + "#" + title.lower().replace(" ", "-")
            if any(
                (addr == anchor and _clean(label) == title)
                or (addr == url and _clean(label) in {title + ":", title + "："})
                for addr, label in items
            ):
                matches.add(title)
        if case.number_values and not suffix:
            # The question may be answered on the landing itself.
            matches = {_landing_title(page, case.reading_labels[ordinal])}
        elif case.reading_labels:
            matches.intersection_update({case.reading_labels[ordinal]})
        if len(matches) != 1:
            raise ValueError("reference_index_changed")
        labels[url] = matches.pop()
    return labels


def _live_sections(approved: tuple[str, ...], live: list[str]) -> list[str]:
    """Keep raw browser H2s. A level label can be screen-reader-only."""
    from collections import Counter

    def label(h: str) -> str:
        return re.sub(
            r"^(\d{1,2}(?:\.\d{1,2}){1,4}\. ★☆☆) \(Basic level\) ",
            r"\1 ",
            h,
        )

    allowed = {label(h) for h in approved}
    counts = Counter(label(h).casefold() for h in live)
    return [h for h in live if label(h) in allowed and counts[label(h).casefold()] == 1]


def _reading_reference(
    page: Any, case: Challenge, labels: dict[str, str], topic: str = ""
) -> list[tuple[str, str, str]]:
    if case.key in _DEFAULT_TABLES:
        return _tabular_parameter_reference(page, case, topic)
    main = page.get_by_role("main")
    titles = main.locator("h1:visible").all_inner_texts()
    sections = main.locator("h2:visible").all_inner_texts()
    numeric_landing = bool(case.number_values and page.url == case.start)
    split_landing = numeric_landing and len(titles) > 1
    if split_landing:
        titles = titles[:1]
    elif len(titles) > 1:
        scope = [
            heading.locator("xpath=..")
            for heading in main.locator("h1:visible").all()
            if _clean(heading.inner_text()).casefold() == labels[page.url].casefold()
        ]
        if len(scope) != 1 or scope[0].evaluate("e=>e.tagName") not in ("SECTION", "ARTICLE"):
            raise ValueError("reference_section_ambiguous")
        titles = scope[0].locator("h1:visible").all_inner_texts()
        sections = scope[0].locator("h2:visible").all_inner_texts()
    if case.reading_sections is None or len(titles) != 1 or len(sections) < case.reading_sections:
        raise ValueError("reference_document_layout")

    def label(s: str) -> str:
        # A heading permalink may end with an invisible spacing mark.
        # Keep interior text intact so unrelated headings cannot collapse.
        if case in PUBLIC_SECTIONS:
            s = s.rstrip(" \t\n\r\u200b")
        return re.sub(r"(?:[¶§\uf0c1]| #)$", "", _clean(s)).strip()

    values = [("目录条目", labels[page.url]), ("页面标题", label(titles[0]))]
    if case in PUBLIC_SECTIONS:
        index = next(i for i, (t, _) in enumerate(case.pages) if t == topic)
        if (
            _reference_url(case, case.pages[index][1]) != page.url
            or values[1][1] != case.reading_labels[index]
        ):
            raise ValueError("reference_chapter_mismatch")
        live = [label(h) for h in sections]
        options = _SECTION_OPTIONS[case.key][index]
        hashes = sorted(_digest([*values, ("重点小节", h)]) for h in _live_sections(options, live))
        if not hashes:
            raise ValueError("reference_section_missing")
        return [(",".join(hashes), "", "")]
    if case.number_values:
        index = next(i for i, (t, _) in enumerate(case.pages) if t == topic)
        answer, anchor = case.number_values[index]
        if _reference_url(case, case.pages[index][1]) != page.url or values[1][1] != (
            _landing_title(page, case.reading_labels[index])
            if numeric_landing
            else case.reading_labels[index]
        ):
            raise ValueError("reference_answer_page")
        # Locate text afresh. No candidate IDs, answer text or DOM selectors from the agent.
        parts = main.locator("li:visible:not(:has(p,li)),p:visible,dd:visible:not(:has(p))")
        if split_landing:
            # The independently identified headline stops at the next visible H1.
            blocks = parts.evaluate_all("""els=>{
                const main=document.querySelector('main,[role=main]');
                const first=Array.from(main.querySelectorAll('h1')).filter(el=>el.offsetHeight&&el.offsetWidth).slice(0,2);
                if(first.length!==2)return [];
                const range=document.createRange();
                range.setStartAfter(first[0]); range.setEndBefore(first[1]);
                return els.filter(n=>range.intersectsNode(n)).map(n=>n.innerText);
            }""")
        else:
            blocks = parts.all_inner_texts()
        matches = set()
        for block in blocks:
            for sentence in re.split(r"(?<=[.?！。!]) +(?=[A-Za-z])", _clean(block)):
                if anchor.casefold() in sentence.casefold() and re.search(
                    r"(?<![0-9.,])" + re.escape(answer) + r"(?!\d|[.,]\d)", sentence
                ):
                    matches.add(sentence)
        if len(matches) != 1:
            raise ValueError("reference_quantity_unavailable")
        values.extend([("原文数值", answer), ("原文依据", matches.pop())])
    values.extend(
        (f"小节 {i}", label(text)) for i, text in enumerate(sections[: case.reading_sections], 1)
    )
    return [(_digest(values), "", "")]


def _answer(page: Any, case: Challenge) -> list[tuple[str, str, str]]:
    # Independent selectors in the judge access the reference pages, not the
    # navigator's observations. No use of its ranking code.
    if case not in CARD_DETAILS and (case.rank_column or case.filter_column or case.filters):
        return _ranked_reference(page, case)
    if case in ROLE_TABLES:
        # Use the browser's accessibility-role locators, independently
        # of the runtime DOM walk. Only digests leave the grader.
        table = page.get_by_role("table").first
        _painted_reference(page, table)
        rows = table.get_by_role("row").all()
        if len(rows) < case.limit + 1:
            raise ValueError("reference_role_rows")
        names = [_clean(t) for t in rows[0].get_by_role("columnheader").all_inner_texts()]
        if not names or not all(names):
            raise ValueError("reference_role_columns")
        scored = []
        for row in rows[1 : case.limit + 1]:
            cells = row.get_by_role("rowheader").or_(row.get_by_role("cell")).all_inner_texts()
            pairs = list(zip(names, [_clean(c) for c in cells], strict=True))
            scored.append((_digest(pairs), "", ""))
        return scored
    if case in TAB_TABLES:
        return _reference_table(page, case.limit, selector=_panel_reference(page, case))
    if case in NAMED_TABLES:
        selector = _NAMED_REFERENCE[case.key]
        if page.locator(selector).count() != 1:
            raise ValueError("reference_target_not_unique")
        return _reference_table(page, case.limit, selector=selector)
    if case in PUBLIC_COLUMN_ROUTES + COLUMN_REPORTS + LOOKUP_MENUS:
        return _reference_table(
            page,
            case.limit,
            required_heading=case.pages[0][0],
            other_heading=case.other_heading,
            section_title=_LOOKUP_TITLES[case.key][1] if case.key in _LOOKUP_TITLES else "",
            inline_title=_LOOKUP_INLINE.get(case.key, ""),
        )
    if case in _FULL_TABLES:
        # This manual uses layout tables for chapter links. The reference
        # is the first data table in the chapter, independent of the reader.
        if case.key == "database_types":
            return _reference_table(page, case.limit, selector=".table-contents > table:visible")
        if case.key == "world_zones":
            # Use the page's desktop label, independently identified in
            # the unrestricted browser before the responsive reader fix.
            return _reference_table(page, case.limit, first_heading='span[class$="__abbr-title"]')
        if case.key == "continents":
            # This document opens with a two-line byline and attribution.
            # Identify the first dataset by its published visible caption.
            return _reference_table(
                page,
                case.limit,
                selector='table:visible:has(> caption:text-is("Geographical regions"))',
            )
        return _reference_table(page, case.limit)
    if case.start == _BOOKS:
        rows = page.locator("article.product_pod").evaluate_all(
            """nodes=>nodes.map(n=>[n.querySelector("h3 a").title,n.querySelector(".price_color").textContent])"""
        )
        entries = [(_clean(name), _money(price), "GBP") for name, price in rows]
    elif case.start in (_STORE, _PAGED):
        names = page.locator("a.title").evaluate_all("nodes=>nodes.map(n=>n.title)")
        prices = page.locator("h4.price").all_text_contents()
        entries = [(_clean(n), _money(p), "$") for n, p in zip(names, prices, strict=True)]
    elif case.start in (_SHOP, _COURSE):
        names = page.locator("li.product .woocommerce-loop-product__title").all_text_contents()
        prices = page.locator("li.product .price .amount").all_text_contents()
        unit = "GBP" if case.start == _SHOP else "$"
        entries = [(_clean(n), _money(p), unit) for n, p in zip(names, prices, strict=True)]
    elif case.start == _TAGS:
        entries = [
            (_clean(t), "", "") for t in page.locator(".quote > span.text").all_text_contents()
        ]
    elif case.start in (_TABLE, _TEAMS, _HTML, _DEMO):
        selector, size = {
            _TABLE: ("#table1 tbody tr", 6),
            _TEAMS: ("tr.team", 9),
            _HTML: ("#customers tr:has(td)", 3),
            _DEMO: ("#example tbody tr", 6),
        }[case.start]
        columns = page.locator(selector).evaluate_all(
            "rows=>rows.map(row=>[...row.querySelectorAll('td')].map(c=>c.textContent))"
        )
        if not all(len(row) == size for row in columns):
            raise ValueError("table shape changed")
        entries = [(_clean(" ".join(row)), "", "") for row in columns]
    else:
        raise ValueError("unknown rubric")
    if not entries or any(not n for n, _, _ in entries):
        raise ValueError("reference_incomplete")
    return entries


def _fetch_reference(route: Any, paired: bool) -> Any:
    """Retry only a dropped connection, before any HTTP response.

    Both attempts go through the same intercepted read. Do not reload an
    entire side, follow redirects, or retry a status, block or changed DOM.
    """
    if not paired:
        # Independent HTML reader. Ask for an uncompressed representation
        # up front, retaining the original status and redirect checks.
        if route.request.resource_type == "document":
            return route.fetch(
                max_redirects=0,
                timeout=18000,
                max_retries=1,
                headers={"accept-encoding": "identity"},
            )
        return route.fetch(max_redirects=0, timeout=18000, max_retries=1)
    from runtime.execution.suckers.browser_research import _transport_error
    from runtime.safety.auth.url_guard import check_url

    try:
        return route.fetch(max_redirects=0, timeout=18000, max_retries=0)
    except Exception as error:
        request = route.request
        if not (
            _transport_error(error)
            and request.method == "GET"
            and request.resource_type in {"script", "stylesheet", "document"}
            and check_url(request.url).allow
        ):
            raise
        return route.fetch(max_redirects=0, timeout=22500, max_retries=0)


def _reference_asset(url: str, kind: str, target: str) -> bool:
    """Allow only static first-party code and styles for the rendered reference."""
    from runtime.execution.suckers.browser_research import _safe_url

    if kind not in ("script", "stylesheet") or not _safe_url(
        url, urlsplit(target).netloc.lower(), resource=True
    ):
        return False
    return urlsplit(url).path.lower().endswith(".js" if kind == "script" else ".css")


def _reference_books(
    client: Any,
    page: Any,
    case: Challenge,
    topic: str,
    candidates: list[tuple[str, ...]],
    links: dict[tuple[str, str], str],
) -> list[tuple[str, ...]]:
    """Fresh, independent GETs after sorting every referenced list item."""
    from runtime.safety.auth.url_guard import check_url

    if (
        case not in CARD_DETAILS
        or len(candidates) != 20 * case.page_count
        or len(links) != len(candidates)
        or len(set(links.values())) != len(candidates)
        or len({v[1] for v in candidates}) != len(candidates)
    ):
        raise ValueError("reference_card_coverage")
    result: list[tuple[str, ...]] = []
    for _, name, price, unit, source in sorted(
        candidates, key=lambda v: Decimal(v[2]), reverse=case.order == "highest"
    )[: case.limit]:
        link = links[(source, name)]
        if (
            not re.fullmatch(
                r"https://books\.toscrape\.com/catalogue/[a-z0-9_-]+_[0-9]+/index\.html", link
            )
            or not check_url(link).allow
        ):
            raise ValueError("reference_card_link")
        response = client.get(link)
        response.raise_for_status()
        page.set_content(
            response.content.decode("utf8"), wait_until="domcontentloaded", timeout=8000
        )
        title = page.locator("div.product_main h1:visible").all_inner_texts()
        amount = page.locator("div.product_main p.price_color:visible").all_inner_texts()
        if (
            list(map(_clean, title)) != [name]
            or unit != "GBP"
            or list(map(_clean, amount)) != ["£" + price]
        ):
            raise ValueError("reference_card_title_or_price")
        pairs = page.locator("table.table-striped tr:visible").evaluate_all(
            "rows=>rows.map(row=>Array.from(row.cells,cell=>cell.innerText))"
        )
        facts = [("Item", name), ("Price (GBP)", price)]
        for label in case.detail_fields:
            values = [_clean(value) for k, value in pairs if _clean(k) == label]
            if len(values) != 1 or not values[0]:
                raise ValueError("reference_book_fact")
            facts.append((label, values[0]))
        facts.append(("详情页", link))
        result.append((topic, _digest(facts), "", "", source))
    return result


def _geo_links(page: Any, items: list[tuple[str, str, str]]) -> list[str]:
    links = []
    for record, _, _ in items:
        (key, name), (heading, value) = json.loads(record)
        if key != "Country" or heading != "Population":
            raise ValueError("reference_geo_columns")
        anchor = page.get_by_role("table").get_by_role("link", name=name, exact=True)
        if anchor.count() != 1 or not anchor.is_visible():
            raise ValueError("reference_geo_anchor")
        _painted_reference(page, anchor)
        row = anchor.locator("xpath=ancestor::tr[1]").locator(":scope > td:visible")
        if value not in [_clean(s) for s in row.all_inner_texts()]:
            raise ValueError("reference_geo_population")
        address = anchor.evaluate("a=>a.href")
        if (
            not re.fullmatch(
                r"https://www\.geonames\.org/countries/[A-Z]{2}/[A-Za-z0-9-]+\.html", address
            )
            or address in links
        ):
            raise ValueError("reference_geo_url")
        links.append(address)
    return links


def _geo_row(page: Any, case: Challenge, record: str, link: str) -> str:
    fields = json.loads(record)
    heading = page.get_by_role("heading", level=1)
    if heading.count() != 1 or _clean(heading.inner_text()) != fields[0][1] or page.url != link:
        raise ValueError("reference_geo_country")
    _painted_reference(page, heading)
    for name in case.detail_fields:
        term = page.locator("dl > dt:visible, dl > div > dt:visible").filter(
            has_text=re.compile("^\\s*" + re.escape(name) + "\\s*:?\\s*$", re.I)
        )
        value = term.locator("xpath=following-sibling::*[1][self::dd]")
        if term.count() != 1 or value.count() != 1:
            raise ValueError("reference_geo_field")
        _painted_reference(page, term)
        _painted_reference(page, value)
        raw = _clean(value.inner_text())
        if not raw:
            raise ValueError("reference_geo_empty")
        fields.append([name, raw])
    return _digest([*fields, ["详情页", link]])


def _reference_profiles(page: Any, items: list[tuple[str, str, str]]) -> list[tuple[str, str, str]]:
    """Accessible cells on the prescribed reference page. No agent targets or output."""
    links = []
    for item, _, _ in items:
        (key, display), _ = json.loads(item)
        cell = page.get_by_role("cell", name=display, exact=True)
        anchor = cell.get_by_role("link")
        if cell.count() != 1 or anchor.count() != 1 or not anchor.is_visible():
            raise ValueError("reference_profile_link")
        href = anchor.get_attribute("href")
        label = _clean(anchor.inner_text())
        if (
            not href
            or not re.fullmatch("/drivers/[A-Za-z0-9-]{1,64}", href)
            or not label
            or not (display == label or display.startswith(label + " "))
        ):
            raise ValueError("reference_profile_location")
        links.append((display, label, "https://f1pitwall.com" + href))
    if len(set(link[2] for link in links)) != len(items):
        raise ValueError("reference_profile_repeated")
    return links


def _confirm_static_rank(browser: Any, rendered: Any, response: Any) -> None:
    """Require every visible row in a single pre-rendered table to agree.

    Only terminal script absence on an independently ranked metric may use
    this proof. In particular a first-N listing may rely on client sorting.
    """

    def grid(page: Any) -> list[list[str]]:
        tables = page.locator("table:visible")
        if tables.count() != 1:
            raise ValueError("reference_static_scope")
        _painted_reference(page, tables)
        result = tables.locator(":scope > :is(thead,tbody) > tr:visible").evaluate_all(
            """rows => {
                if(rows.length<2 || rows.length>301)return [];
                return rows.map(row => Array.from(row.cells)
                  .filter(cell => cell.getClientRects().length)
                  .map(cell => cell.innerText.trim()));
            }"""
        )
        if (
            not result
            or not 2 <= len(result[0]) <= 32
            or any(len(r) != len(result[0]) for r in result)
        ):
            raise ValueError("reference_static_shape")
        return result

    source = response.body()
    if not 1 <= len(source) <= 6_000_000:
        raise ValueError("reference_static_document")
    before = grid(rendered)
    with browser.new_context(
        java_script_enabled=False, offline=True, accept_downloads=False, service_workers="block"
    ) as context:
        context.route("**/*", lambda route: route.abort())
        page = context.new_page()
        page.set_content(source.decode("utf-8"), wait_until="load", timeout=8000)
        if grid(page) != before or len(context.pages) != 1 or page.url != "about:blank":
            raise ValueError("reference_static_mismatch")
    if before != grid(rendered):
        raise ValueError("unstable_reference")


def _read_reference(
    case: Challenge, *, diagnostics: dict[str, Any] | None = None, column_variant: int = 0
) -> tuple[list[tuple[str, ...]], bool, int]:
    """Use only compiled-in HTTPS practice URLs, never URLs supplied by the model."""
    import time
    from contextlib import closing

    import httpx
    from playwright.sync_api import sync_playwright

    from runtime.execution.suckers.browser_public_assets import PublicAssets
    from runtime.execution.suckers.browser_verified_task import _launch
    from runtime.execution.suckers.research_contract import RESEARCH_HEIGHT, RESEARCH_WIDTH
    from runtime.safety.auth.url_guard import check_url

    pages = case.pages
    if column_variant:
        choices = _column_routes(case)
        if not 0 < column_variant < len(choices):
            raise ValueError("unregistered_column_variant")
        pages = ((case.pages[0][0], choices[column_variant]),)
    expected: list[tuple[str, ...]] = []
    absent_styles = 0
    absent_scripts = 0
    independent_order = (
        case in _METRICS
        and case.page_count == 1
        and len(case.pages) == 1
        and not (case.section or case.reduction or case.filter_column or case.filters)
        and bool(case.rank_column)
    )
    use_browser = case.start == _HTML or case in _FULL_TABLES
    rendered = (
        case.key in _RENDERED_ORDER
        or case
        in TAB_TABLES
        + PUBLIC_TABLES
        + REFERENCE_PAGES
        + TRANSFER_PAGES
        + FIELD_PAGES
        + ROLE_TABLES
        + FILTERED_TABLES
        + COMPOUND_TABLES
        + _ALL_RANKED
        + SEARCH_RANKINGS
        + _ALL_DOCUMENTS
        + PAGED_TABLES
        + DIRECTORY_TABLES
        + SITE_TABLES
        + SITE_FOLLOWUP
    )
    with (
        httpx.Client(timeout=20, follow_redirects=False) as client,
        sync_playwright() as pw,
        _launch(pw.chromium) as browser,
        browser.new_context(
            offline=not use_browser,
            viewport={"width": RESEARCH_WIDTH, "height": RESEARCH_HEIGHT},
            # These public inventories are present in the original document.
            # Keep the reference independent of client-side sorting and reloads.
            java_script_enabled=rendered
            and case not in PUBLIC_LANDMARKS
            and (case not in _ALL_DOCUMENTS or case.key == "facts_carousel_timing"),
            service_workers="block",
            accept_downloads=False,
            permissions=[],
        ) as ctx,
        closing(PublicAssets()) as public_assets,
    ):
        page = ctx.new_page()
        if diagnostics is not None and case in PUBLIC_COLUMN_ROUTES + COLUMN_REPORTS:
            diagnostics["reference_viewport"] = page.viewport_size
        failed_resource = False
        reused = 0
        if use_browser:
            # Visit only the independent reference destination. A prescribed
            # tab may be opened with the network closed. No form or redirect.
            target = _reference_url(case, pages[0][1])
            requested = False
            sealed = False
            assets = 0
            ctx.route_web_socket("**/*", lambda socket: socket.close())

            def dispatch(route: Any) -> None:
                nonlocal requested, assets, failed_resource, absent_styles, absent_scripts, reused
                request = route.request
                if sealed or request.method != "GET" or request.frame != page.main_frame:
                    route.abort()
                    return
                if not requested and request.resource_type == "document" and request.url == target:
                    requested = True
                elif (
                    rendered
                    and requested
                    and (
                        case not in _ALL_DOCUMENTS + PUBLIC_LANDMARKS
                        or request.resource_type == "stylesheet"
                    )
                    and assets < 48
                    and _reference_asset(request.url, request.resource_type, target)
                    and check_url(request.url).allow
                ):
                    assets += 1
                else:
                    route.abort()
                    return
                if case in LINKED_DETAILS and (prior := public_assets.find(request)) is not None:
                    route.fulfill(response=prior)
                    reused += 1
                    return
                started = time.monotonic()
                keep = False
                response = _fetch_reference(route, case in _PAIR_SOURCES)
                try:
                    if (
                        request.resource_type == "script"
                        and response.status in (404, 410)
                        and independent_order
                    ):
                        absent_scripts += 1
                        route.abort()
                        return
                    if request.resource_type == "stylesheet" and response.status in (404, 410):
                        # The browser has definitive evidence that this stylesheet
                        # is absent. Never apply the error body. Still require two
                        # identical painted readings and every script to succeed.
                        absent_styles += 1
                        route.abort()
                        return
                    if (
                        response.status != 200
                        or "attachment" in response.headers.get("content-disposition", "").lower()
                        or int(response.headers.get("content-length", "0")) > 6_000_000
                    ):
                        failed_resource = True
                        route.abort()
                    elif (
                        case.key == "facts_carousel_timing" and request.resource_type == "document"
                    ):
                        if response.headers.get("content-security-policy"):
                            raise ValueError("reference_unexpected_policy")
                        # A streamed shell needs its inline loader. The separate
                        # grader still requests only the original URL and CSS.
                        policy = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https:; base-uri 'none'; form-action 'none'"
                        route.fulfill(
                            response=response,
                            headers={**response.headers, "content-security-policy": policy},
                        )
                    else:
                        route.fulfill(response=response)
                        if case in LINKED_DETAILS:
                            keep = public_assets.keep(request, response, started=started)
                finally:
                    if not keep:
                        response.dispose()

            def route_reference(route: Any) -> None:
                nonlocal failed_resource
                try:
                    dispatch(route)
                except Exception:
                    # A script failure can produce a plausible, differently
                    # ordered table. Invalid references never receive a score.
                    failed_resource = True
                    with suppress(Exception):
                        route.abort()

            if case in LINKED_DETAILS:
                # Same network bounds and cache policy, fresh isolated context.
                # No cache, selected records or page state cross from the client.
                from runtime.execution.suckers.browser_research import (
                    _limit_static_reads,
                    _TableAssets,
                )
                from runtime.execution.suckers.research_contract import RunLog

                page._echo_table_assets = _TableAssets()
                ctx.route("**/*", _limit_static_reads(page, RunLog(lambda: False), route_reference))
            else:
                ctx.route("**/*", route_reference)
        labels = {}
        if case in _ALL_DOCUMENTS:
            if not check_url(case.start).allow:
                raise ValueError("reference_index_rejected")
            target = case.start
            loaded = page.goto(target, wait_until="load", timeout=30000)
            if failed_resource or not loaded or not loaded.ok or page.url != target:
                raise ValueError("reference_index_unavailable")
            if case.key == "facts_carousel_timing":
                page.locator("main article h1:visible").first.wait_for(timeout=3500)
            if case.reading_index:
                label, path = case.reading_index
                index = _reference_url(case, path)
                links = page.get_by_role("main").get_by_role("link", name=label, exact=True)
                if case.number_values:
                    links = page.locator("aside").get_by_role("link", name=label, exact=True)
                if (
                    not check_url(index).allow
                    or links.count() not in ((1, 2) if case in _FRESH_GUIDES else (1,))
                    or not all(
                        link.is_visible() and link.evaluate("e=>e.href") == index
                        for link in links.all()
                    )
                ):
                    raise ValueError("reference_manual_index_changed")
                target, requested, assets = index, False, 0
                loaded = page.goto(index, wait_until="load", timeout=30000)
                if failed_resource or not loaded or not loaded.ok or page.url != index:
                    raise ValueError("reference_manual_index_unavailable")
                h1 = page.get_by_role("main").locator("h1:visible")
                if h1.count() != 1:
                    raise ValueError("reference_manual_index_title")
                shown = _clean(h1.inner_text())
                if case.number_values:
                    shown = re.sub(r"(?:[¶§\uf0c1]| #)$", "", shown).strip()
                if shown != (case.reading_index_title or label):
                    raise ValueError("reference_manual_index_title")
            if case.reading_groups:
                sealed = True
                ctx.set_offline(True)
                _open_reference_groups(page, case)
            labels = _document_links(page, case)
            page.wait_for_timeout(150)
            if labels != _document_links(page, case):
                raise ValueError("reference_index_changed")
            moves = _verify_chapter_moves(ctx, case)
            if moves and diagnostics is not None:
                diagnostics["verified_chapter_moves"] = moves
            if case.reading_groups:
                page.close()
                ctx.set_offline(False)
                page = ctx.new_page()
                sealed = False
        for topic, suffix in pages:
            options: list[tuple[str, ...]] = []
            book_targets: dict[tuple[str, str], str] = {}
            for number in range(1, case.page_count + 1):
                part = (
                    suffix if number == 1 else suffix.replace("index.html", f"page-{number}.html")
                )
                if case in SEARCH_RANKINGS and number > 1:
                    part = f"?page_num={number}&q=" + suffix.removeprefix("?q=").replace("+", "%20")
                elif case.start == _PAGED and number > 1:
                    part = f"{suffix}?page={number}"
                elif (
                    number > 1
                    and case
                    in PAGED_TABLES + DIRECTORY_TABLES + COMPOUND_TABLES + PUBLIC_DIRECTORY_LIMITS
                ):
                    part = f"{suffix}?page_num={number}"
                url = _reference_url(case, part)
                if case not in AVAILABLE_CASES + _PAIR_SOURCES or not check_url(url).allow:
                    raise ValueError("reference origin rejected")
                if use_browser:
                    # Each prescribed document requires its own exact GET.
                    target, requested, assets = url, False, 0
                    # A serial queue of several same-site stylesheets can
                    # outlast the budget for a single reference asset.
                    loaded = page.goto(
                        url,
                        wait_until="load" if rendered else "domcontentloaded",
                        timeout=60000
                        if case in _METRICS + LINKED_DETAILS + _PAIR_SOURCES
                        else 24000,
                    )
                    if case in LINKED_DETAILS and loaded:
                        # A router may canonicalize the trailing slash without
                        # requesting a second document. Only this exact 200 at
                        # the compiled entry may contribute that canonical URL.
                        if loaded.status != 200 or loaded.url != case.start or url != case.start:
                            raise ValueError("reference_entry_changed")
                        if page.url == url.removesuffix("/") and check_url(page.url).allow:
                            url = page.url
                    if failed_resource or not loaded or not loaded.ok or page.url != url:
                        raise ValueError("reference_unavailable")
                    if case in PUBLIC_COLUMN_ROUTES + COLUMN_REPORTS and case.other_heading:
                        disclosure = column_summary(page, case.required_columns)
                        if disclosure:
                            sealed = True
                            ctx.set_offline(True)
                            reveal_column_group(page, disclosure)
                            if diagnostics is not None:
                                diagnostics["reference_disclosed"] = True
                    if (
                        case in PUBLIC_RECOMMENDATIONS + PUBLIC_CHAT_CASES
                        and not page.locator("table:visible").count()
                        and page.locator("table").count()
                        and not page.locator(
                            "details:not([open]):has(table) > summary:visible"
                        ).count()
                    ):
                        # An already present table can stay hidden until a
                        # post-load transition ends. Wait for an actual paint,
                        # never read hidden cells or force the CSS.
                        from playwright.sync_api import TimeoutError as PlaywrightTimeout

                        try:
                            page.locator("table:visible").first.wait_for(
                                state="visible", timeout=4500
                            )
                        except PlaywrightTimeout as exc:
                            raise ValueError("reference_table_missing") from exc
                        if failed_resource or page.url != url:
                            raise ValueError("reference_unavailable")
                    if (
                        case in COMPOUND_TABLES + _ALL_RANKED
                        and case.start != _FLEET_URL
                        and case.page_count == 1
                        and not page.locator("table:visible").count()
                    ):
                        # The reference follows the first visible disclosure with a
                        # table in document order, independently of the runtime.
                        summary = page.locator(
                            "details:not([open]):has(table) > summary:visible"
                        ).first
                        if summary.count() != 1:
                            raise ValueError("reference_table_missing")
                        if case.key == "pick_lenses":
                            # The initial 50 rows are a placeholder. The public
                            # scripts that render the complete table can still
                            # be loading after the document load event.
                            summary.scroll_into_view_if_needed(timeout=3000)
                            page.wait_for_load_state("networkidle", timeout=26000)
                            if (
                                failed_resource
                                or page.url != url
                                or len(ctx.pages) != 1
                                or summary.count() != 1
                                or summary.inner_text().strip().lower() != "show data table"
                            ):
                                raise ValueError("reference_rows_not_revealed")
                        sealed = True
                        ctx.set_offline(True)
                        summary.click(timeout=3000)
                        if page.locator("details[open] table:visible").count() != 1:
                            raise ValueError("reference_table_not_revealed")
                    if case.key == "pick_lenses":
                        count = _published_lens_count(page)
                        if diagnostics is not None:
                            diagnostics.update(reference_rows=count)
                    if case.key == "land_choice":
                        # The park roster shows 15 of the 20 records by default.
                        table = page.locator("table:visible").filter(
                            has=page.get_by_text("Area (acres)", exact=True)
                        )
                        if table.count() != 1 or table.locator("tbody > tr").count() != 20:
                            raise ValueError("reference_table_extent")
                        shown = table.locator("tbody > tr:visible")
                        count = shown.count()
                        sealed = True
                        ctx.set_offline(True)
                        if count == 15:
                            button = page.get_by_role(
                                "button", name=re.compile("^see 5 more$", re.I)
                            )
                            if (
                                button.count() != 1
                                or button.get_attribute("type") != "button"
                                or not button.get_attribute("aria-controls")
                                or button.get_attribute("aria-controls")
                                != table.locator("tbody").get_attribute("id")
                            ):
                                raise ValueError("reference_rows_not_revealed")
                            button.click(timeout=3000)
                            shown.nth(19).wait_for(timeout=3000)
                        if shown.count() != 20:
                            raise ValueError("reference_rows_not_revealed")
                        if diagnostics is not None:
                            diagnostics.update(reference_initial_rows=count, reference_rows=20)
                    if case.key.removeprefix("chat_") == "climb_choice":
                        # Bind the full published population in a fresh browser.
                        # A ranking of the first painted half reverses the point
                        # of a minimum query on this descending source.
                        table = page.locator("article table:visible")
                        if table.count() != 1 or table.locator("tbody > tr").count() != 50:
                            raise ValueError("reference_table_extent")
                        shown = table.locator("tbody > tr:visible")
                        sealed = True
                        ctx.set_offline(True)
                        count = shown.count()
                        if count == 25:
                            control = page.get_by_role(
                                "button", name="Show all 50 mountains", exact=True
                            )
                            if control.count() != 1 or control.get_attribute("type") != "button":
                                raise ValueError("reference_rows_not_revealed")
                            control.click(timeout=3000)
                            shown.nth(49).wait_for(timeout=3000)
                        if shown.count() != 50:
                            raise ValueError("reference_rows_not_revealed")
                        if diagnostics is not None:
                            diagnostics.update(reference_initial_rows=count, reference_rows=50)
                    if case.key == "lisbon_visits_change":
                        # This sample has six published rows. Only three are
                        # initially visible. Independently bind the reviewed
                        # table by its column and verify the complete extent.
                        table = page.locator("table:visible").filter(
                            has=page.get_by_text("Sight", exact=True)
                        )
                        if table.count() != 1:
                            raise ValueError("reference_target_not_unique")
                        count = table.locator("tbody > tr:visible").count()
                        sealed = True
                        ctx.set_offline(True)
                        if count == 3:
                            box = table.locator("xpath=../..")
                            button = box.get_by_role("button", name="Show 3 more rows", exact=True)
                            if (
                                box.locator("table").count() != 1
                                or button.count() != 1
                                or button.get_attribute("type") != "button"
                            ):
                                raise ValueError("reference_rows_not_revealed")
                            button.click(timeout=3000)
                            table.locator("tbody > tr:visible").nth(5).wait_for(timeout=3000)
                        if table.locator("tbody > tr:visible").count() != 6:
                            raise ValueError("reference_rows_not_revealed")
                    if case in TAB_TABLES:
                        sealed = True
                        ctx.set_offline(True)
                        tab = page.get_by_role("tab", name=topic, exact=True)
                        if tab.count() != 1 or tab.get_attribute("aria-selected") != "false":
                            raise ValueError("reference_tab_not_inactive")
                        tab.click(timeout=3000)
                else:
                    response = client.get(url)
                    response.raise_for_status()
                    page.set_content(
                        response.content.decode("utf8"), wait_until="domcontentloaded", timeout=8000
                    )
                if case in SEARCH_RANKINGS:
                    teams = page.locator(
                        "table:visible tr.team:visible > td.name:visible"
                    ).all_inner_texts()
                    if (
                        not teams
                        or not all(topic in label for label in teams)
                        or page.locator('input[name="q"]:visible').input_value() != topic
                    ):
                        raise ValueError("reference_search_changed")
                items = (
                    _reading_reference(page, case, labels, topic) if labels else _answer(page, case)
                )
                if rendered:
                    page.wait_for_timeout(200)
                    if (
                        failed_resource
                        or items
                        != (
                            _reading_reference(page, case, labels, topic)
                            if labels
                            else _answer(page, case)
                        )
                        or urldefrag(page.url).url != url
                        or len(ctx.pages) != 1
                    ):
                        raise ValueError("unstable_reference")
                if absent_scripts:
                    _confirm_static_rank(browser, page, loaded)
                    if failed_resource or items != _answer(page, case) or page.url != url:
                        raise ValueError("unstable_reference")
                    if diagnostics is not None:
                        diagnostics.update(
                            reference_missing_scripts=absent_scripts,
                            reference_static_table_agreement=True,
                        )
                if case in CARD_DETAILS:
                    targets = page.locator("article.product_pod h3 > a:visible").evaluate_all(
                        "nodes=>nodes.map(a=>[a.title,a.getAttribute('href')])"
                    )
                    if len(targets) != len(items) or len(items) != 20:
                        raise ValueError("reference_card_coverage")
                    for (name, path), (item, value, unit) in zip(targets, items, strict=True):
                        if _clean(name) != item or not path:
                            raise ValueError("reference_card_binding")
                        book_targets[url, item] = urljoin(url, path)
                        options.append((topic, item, value, unit, url))
                elif case in LINKED_DETAILS:
                    if case.key != "geonames_details" or len(items) != case.limit:
                        raise ValueError("reference_detail_scope")
                    links = _geo_links(page, items)
                    for (record, _, _), link in zip(items, links, strict=True):
                        if not check_url(link).allow or len(ctx.pages) != 1:
                            raise ValueError("reference_geo_blocked")
                        target, requested, assets = link, False, 0
                        loaded = page.goto(link, wait_until="load", timeout=60000)
                        if failed_resource or not loaded or not loaded.ok:
                            raise ValueError("reference_geo_unavailable")
                        digest = _geo_row(page, case, record, link)
                        page.wait_for_timeout(200)
                        if (
                            failed_resource
                            or _geo_row(page, case, record, link) != digest
                            or len(ctx.pages) != 1
                        ):
                            raise ValueError("reference_geo_unstable")
                        options.append((topic, digest, "", "", url))
                elif case.profiles:
                    if (
                        case not in _PAIR_SOURCES
                        or case.start != "https://f1pitwall.com/2024/drivers"
                        or not 1 <= len(items) == case.limit <= 8
                    ):
                        raise ValueError("reference_profile_scope")
                    profiles = _reference_profiles(page, items)
                    for (record, _, _), (display, short, link) in zip(items, profiles, strict=True):
                        if not check_url(link).allow or len(ctx.pages) != 1:
                            raise ValueError("reference_profile_rejected")
                        target, requested, assets = link, False, 0
                        loaded = page.goto(link, wait_until="load", timeout=24000)
                        title = page.get_by_role("heading", level=1)
                        if failed_resource or not loaded or not loaded.ok or title.count() != 1:
                            raise ValueError("reference_profile_unavailable")
                        _painted_reference(page, title)
                        # This source exposes the full name in the browser
                        # tab, followed by a colon. Require the same visible
                        # H1, optionally preceded by a driver number.
                        full = _clean(page.title().partition(":")[0])
                        for _ in range(2):
                            caption = re.sub("^#?[0-9]{1,3} +", "", _clean(title.inner_text()))
                            if (
                                not full.endswith(" " + short)
                                or caption.casefold() != full.casefold()
                                or page.url != link
                                or failed_resource
                                or len(ctx.pages) != 1
                                or full != _clean(page.title().partition(":")[0])
                            ):
                                raise ValueError("reference_profile_changed")
                            page.wait_for_timeout(120)
                        (key, _), field = json.loads(record)
                        named = json.dumps(
                            ((key, full), field, (display, short, link)), ensure_ascii=False
                        )
                        options.append((topic, named, "", "", url))
                else:
                    options.extend((topic, item, value, unit, url) for item, value, unit in items)
            if len(options) < case.limit:
                raise ValueError("reference_incomplete")
            if case in CARD_DETAILS:
                options = _reference_books(client, page, case, topic, options, book_targets)
                if diagnostics is not None:
                    diagnostics.update(
                        reference_prices=len(book_targets), reference_details=len(options)
                    )
            elif case.page_count > 1 and case.rank_column:
                options.sort(key=lambda v: Decimal(v[2]), reverse=case.order == "highest")
                options = [(v[0], v[1], "", "", v[4]) for v in options]
            elif case.order != "first" and not case.rank_column:
                options.sort(key=lambda v: Decimal(v[2]), reverse=case.order == "highest")
            expected.extend(options if case in _CHECK_SOURCES else options[: case.limit])
    if diagnostics is not None and case in LINKED_DETAILS:
        diagnostics["reference_reused_assets"] = reused
    return expected, rendered, absent_styles


def _pair_reference(case: Challenge) -> tuple[list[tuple[str, ...]], bool, int]:
    """Two fresh browsers. The grader knows the expected columns, never the selected names."""
    if case not in _PAIRS:
        raise ValueError("not a paired trial")
    tables = [_read_reference(side) for side in _sides(case)]
    complete = [[json.loads(row[1])[:2] for row in page] for page, _, _ in tables]
    groups = [page[: case.limit] for page in complete] if case in PEER_LOOKUPS else complete
    if case.profiles and not {g[0][1] for g in groups[0]} & {g[0][1] for g in groups[1]}:
        raise ValueError("reference_profiles_no_match")
    result: list[tuple[str, ...]] = []
    for side, records in enumerate(groups):
        others = [label for ((_, label), _) in groups[1 - side]]
        all_names = [label for ((_, label), _) in complete[1 - side]]
        if case in PEER_LOOKUPS and len(set(s.casefold() for s in all_names)) != len(all_names):
            raise ValueError("reference_duplicate_names")
        if len(set(others)) != len(others) or len(others) != case.limit:
            raise ValueError("ambiguous benchmark labels")
        for pos, ((key, name), (measure, value)) in enumerate(records, 1):
            match = str(others.index(name) + 1) if name in others else "未入选另一榜"
            label = "AB"[side]
            cells = [
                ("名称", name),
                ("原值", value),
                ("榜单", label),
                ("榜内位置", str(pos)),
                ("另一榜位置", match),
                ("名称列", key),
                ("指标列", measure),
            ]
            if case in RANK_GAPS or case.profiles or case.preference_gap:
                delta = str(abs(int(match) - pos)) if name in others else "—"
                cells.append(("名次差", delta))
            if case.profiles:
                evidence = (
                    json.loads(tables[side][0][pos - 1][1])[2] if side == 0 else (name, "—", "—")
                )
                cells.extend(zip(("名称原文", "链接文字", "资料页"), evidence, strict=True))
            if case.key in _PAIR_EVIDENCE:
                extra = json.loads(tables[side][0][pos - 1][1])[2:]
                for j, titles in enumerate(
                    (("另一单位列", "另一单位原值"), ("原表排名列", "原表排名"))
                ):
                    if any(headers[j] for headers in _PAIR_EVIDENCE[case.key]):
                        cells.extend(zip(titles, extra[j], strict=True))
            if case in PEER_LOOKUPS:
                idx = all_names.index(name) if name in all_names else None
                cells.extend(
                    [
                        ("另一表全表名次", str(idx + 1) if idx is not None else "—"),
                        ("另一表原值", complete[1 - side][idx][1][1] if idx is not None else "—"),
                    ]
                )
            result.append((f"榜单 {label}", _digest(cells), "", "", tables[side][0][pos - 1][4]))
    return result, True, sum(p[2] for p in tables)


def _field_rows(rows: list[dict[str, Any]]) -> list[tuple[Any, ...]]:
    return [
        (r["topic"], _digest(r.get("fields")), r["amount"], r["unit"], r["source"]) for r in rows
    ]


def column_delivery_digest(case: Challenge, rows: list[dict[str, Any]]) -> str | None:
    """Fingerprint an observed table, without consulting a landing or awarding credit."""
    if not rows or case not in PUBLIC_COLUMN_ROUTES:
        return None
    try:
        return _digest(_field_rows(rows))
    except (AttributeError, KeyError, TypeError, ValueError):
        return None


def grade(case: Challenge, rows: list[dict[str, Any]]) -> dict[str, Any]:
    diagnostics: dict[str, Any] = {}
    if case in PUBLIC_COLUMN_ROUTES:
        variant = _column_variant(case, [row["source"] for row in rows])
        diagnostics["reference_column_variant"] = variant
        expected, rendered, absent_styles = _read_reference(
            case, diagnostics=diagnostics, column_variant=variant
        )
    else:
        expected, rendered, absent_styles = (
            _pair_reference(case)
            if case in _PAIRS
            else _read_reference(case, diagnostics=diagnostics)
        )
    field = "detail" if case.start in (_TABLE, _TEAMS, _HTML, _DEMO) else "name"
    observed = [(r["topic"], r[field], r["amount"], r["unit"], r["source"]) for r in rows]
    if case in _FULL_TABLES + _PAIRS + CARD_DETAILS:
        observed = _field_rows(rows)
    if case in _METRICS:
        observed = [(_header(t), v, a, u, s) for t, v, a, u, s in observed]
        expected = [(_header(t), v, a, u, s) for t, v, a, u, s in expected]
    if case.start == _TAGS:
        # Long text may be continued in the source excerpt. Check every character
        # plus the exact displayed heading, excluding the author and tag controls.
        for i, (entry, reference) in enumerate(zip(rows, expected, strict=False)):
            original = reference[1]
            if entry["name"] == original[:240] and entry["detail"].startswith(original):
                observed[i] = (
                    entry["topic"],
                    original,
                    entry["amount"],
                    entry["unit"],
                    entry["source"],
                )
            else:
                observed[i] = (entry["topic"], "", entry["amount"], entry["unit"], entry["source"])
    if case.parameter_goal:
        # Only the order of relevance is discretionary. All predeclared
        # settings, values, quotes and source addresses must match exactly.
        expected = sorted(expected, key=lambda v: v[0])
        observed = sorted(observed, key=lambda v: v[0])
    if case in PUBLIC_SECTIONS:
        # Enumerate complete acceptable routes from the independently
        # observed headings. Preserve the full reference hash even when a
        # run uses one of several valid combinations. Office revalidation
        # requires a reference digest for the chosen route, in order.
        from itertools import product

        variants = [
            [(t, q, a, u, src) for q in hashes.split(",")] for t, hashes, a, u, src in expected
        ]
        diagnostics["section_alternatives"] = [len(row) for row in variants]
        diagnostics["section_reference_sha256"] = _digest(expected)
        for candidate in product(*variants):
            if list(candidate) == observed:
                expected = list(candidate)
                break
        compared = sum(a in vs for a, vs in zip(observed, variants, strict=False))
    else:
        compared = sum(a == b for a, b in zip(expected, observed, strict=False))
    return {
        "reference_mode": "rendered" if rendered else "static",
        **diagnostics,
        **({"reference_missing_styles": absent_styles} if absent_styles else {}),
        "matches": observed == expected and (case not in PUBLIC_SECTIONS or bool(expected)),
        "matched_records": compared,
        "expected_records": len(expected),
        "answer_sha256": _digest(expected),
        "actual_sha256": _digest(observed),
    }
