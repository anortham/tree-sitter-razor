#include "tree_sitter/alloc.h"
#include "tree_sitter/array.h"
#include "tree_sitter/parser.h"

#include <string.h>
#include <wctype.h>

enum TokenType {
    OPT_SEMI,
    INTERPOLATION_REGULAR_START,
    INTERPOLATION_VERBATIM_START,
    INTERPOLATION_RAW_START,
    INTERPOLATION_START_QUOTE,
    INTERPOLATION_END_QUOTE,
    INTERPOLATION_OPEN_BRACE,
    INTERPOLATION_CLOSE_BRACE,
    INTERPOLATION_STRING_CONTENT,
    RAW_STRING_START,
    RAW_STRING_END,
    RAW_STRING_CONTENT,
    START_TAG_NAME,
    VOID_TAG_NAME,
    SCRIPT_START_TAG_NAME,
    STYLE_START_TAG_NAME,
    END_TAG_NAME,
    SELF_CLOSING_TAG_DELIMITER,
    RAW_TEXT,
    RAZOR_MARKER,
    RAZOR_IMPLICIT_END,
    BASE_TYPE_OPEN,
    IMPLICIT_TABLE_SECTION_END,
    TABLE_SECTION_START,
    SECTION_MARKER,
    DOUBLE_QUOTED_TEXT,
    DOUBLE_QUOTED_TAIL,
    SINGLE_QUOTED_TEXT,
    SINGLE_QUOTED_TAIL,
};

typedef enum {
    REGULAR = 1 << 0,
    VERBATIM = 1 << 1,
    RAW = 1 << 2,
} StringType;

typedef struct {
    uint8_t dollar_count;
    uint8_t open_brace_count;
    uint8_t quote_count;
    StringType string_type;
} Interpolation;

typedef Array(char) TagName;

static inline bool is_regular(Interpolation *interpolation) { return interpolation->string_type & REGULAR; }

static inline bool is_verbatim(Interpolation *interpolation) { return interpolation->string_type & VERBATIM; }

static inline bool is_raw(Interpolation *interpolation) { return interpolation->string_type & RAW; }

typedef struct {
    uint8_t quote_count;
    Array(Interpolation) interpolation_stack;
    Array(TagName) tag_stack;
} Scanner;

static inline void advance(TSLexer *lexer) { lexer->advance(lexer, false); }

static inline void skip(TSLexer *lexer) { lexer->advance(lexer, true); }

static inline bool is_identifier_start(int32_t character) { return character == '_' || iswalpha(character); }

static bool scan_word(TSLexer *lexer, const char *word) {
    for (; *word; word++) {
        if (lexer->lookahead != *word) return false;
        advance(lexer);
    }
    return true;
}

static bool scan_section_header(TSLexer *lexer) {
    if (!scan_word(lexer, "section") || !iswspace(lexer->lookahead)) return false;
    while (iswspace(lexer->lookahead)) advance(lexer);
    if (!is_identifier_start(lexer->lookahead)) return false;
    while (lexer->lookahead == '_' || iswalnum(lexer->lookahead)) advance(lexer);
    while (iswspace(lexer->lookahead)) advance(lexer);
    return lexer->lookahead == '{';
}

static inline bool is_digit(int32_t character) { return character >= '0' && character <= '9'; }

static bool finish_razor_marker(TSLexer *lexer, const bool *valid_symbols) {
    if (!valid_symbols[RAZOR_MARKER] || !lexer->lookahead || is_digit(lexer->lookahead) || iswspace(lexer->lookahead) || lexer->lookahead == '@' || lexer->lookahead == '*' ||
        lexer->lookahead == ':' || lexer->lookahead == '{' || lexer->lookahead == '<') {
        return false;
    }

    lexer->result_symbol =
        valid_symbols[SECTION_MARKER] && scan_section_header(lexer) ? SECTION_MARKER : RAZOR_MARKER;
    return true;
}

static bool scan_razor_marker(TSLexer *lexer, const bool *valid_symbols) {
    if (lexer->lookahead != '@') return false;
    advance(lexer);
    lexer->mark_end(lexer);
    return finish_razor_marker(lexer, valid_symbols);
}

static inline bool is_tag_name_character(int32_t character) {
    return (character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z') ||
           (character >= '0' && character <= '9') || character == '_' || character == '-' || character == ':' ||
           character == '.' || (character >= 0x80 && !iswspace(character));
}

static TagName scan_tag_name(TSLexer *lexer) {
    TagName name = array_new();
    while (is_tag_name_character(lexer->lookahead)) {
        uint32_t c = lexer->lookahead;
        if (c < 0x80) {
            array_push(&name, (char)c);
        } else {
            if (c < 0x800) {
                array_push(&name, (char)(0xc0 | (c >> 6)));
            } else {
                if (c < 0x10000) {
                    array_push(&name, (char)(0xe0 | (c >> 12)));
                } else {
                    array_push(&name, (char)(0xf0 | (c >> 18)));
                    array_push(&name, (char)(0x80 | ((c >> 12) & 63)));
                }
                array_push(&name, (char)(0x80 | ((c >> 6) & 63)));
            }
            array_push(&name, (char)(0x80 | (c & 63)));
        }
        advance(lexer);
    }
    return name;
}

static bool tag_name_is_valid(const TagName *name) {
    if (name->size == 0 || name->contents[0] == '.' || name->contents[name->size - 1] == '.') return false;
    for (unsigned i = 1; i < name->size; i++) {
        if (name->contents[i] == '.' && name->contents[i - 1] == '.') return false;
    }
    return true;
}

static bool tag_name_equals_literal(const TagName *name, const char *literal) {
    size_t length = strlen(literal);
    return name->size == length && memcmp(name->contents, literal, length) == 0;
}

static bool tag_names_equal(const TagName *left, const TagName *right) {
    if (left->size != right->size) return false;
    for (unsigned i = 0; i < left->size; i++) {
        unsigned char a = left->contents[i], b = right->contents[i];
        if (a != b && (a >= 0x80 || b >= 0x80 || towlower(a) != towlower(b))) return false;
    }
    return true;
}

static bool is_void_tag(const TagName *name) {
    static const char *const names[] = {
        "area", "base", "br", "col", "embed", "hr", "img", "input",
        "link", "meta", "param", "source", "track", "wbr",
    };
    for (unsigned i = 0; i < sizeof(names) / sizeof(names[0]); i++) {
        if (tag_name_equals_literal(name, names[i])) return true;
    }
    return false;
}

static void clear_tag_stack(Scanner *scanner) {
    for (unsigned i = 0; i < scanner->tag_stack.size; i++) {
        array_delete(&scanner->tag_stack.contents[i]);
    }
    array_clear(&scanner->tag_stack);
}

static void pop_tag(Scanner *scanner) {
    TagName name = array_pop(&scanner->tag_stack);
    array_delete(&name);
}

static bool scan_raw_text(Scanner *scanner, TSLexer *lexer) {
    if (scanner->tag_stack.size == 0) return false;

    const TagName *name = array_back(&scanner->tag_stack);
    const char *delimiter = tag_name_equals_literal(name, "script") ? "</script" : "</style";
    unsigned delimiter_index = 0;
    bool did_advance = false;
    lexer->mark_end(lexer);

    while (lexer->lookahead) {
        if (towlower(lexer->lookahead) == (wint_t)(unsigned char)delimiter[delimiter_index]) {
            delimiter_index++;
            if (delimiter[delimiter_index] == '\0') break;
            advance(lexer);
        } else {
            delimiter_index = 0;
            advance(lexer);
            did_advance = true;
            lexer->mark_end(lexer);
        }
    }

    lexer->result_symbol = RAW_TEXT;
    return did_advance;
}

static bool scan_markup_tag(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    TagName name = scan_tag_name(lexer);
    if (!tag_name_is_valid(&name)) {
        array_delete(&name);
        return false;
    }

    if (valid_symbols[END_TAG_NAME]) {
        const TagName *open_name = scanner->tag_stack.size > 0 ? array_back(&scanner->tag_stack) : NULL;
        if (open_name && (open_name->size == 0 || tag_names_equal(open_name, &name))) {
            pop_tag(scanner);
            array_delete(&name);
            lexer->result_symbol = END_TAG_NAME;
            return true;
        }
        array_delete(&name);
        return false;
    }

    if (is_void_tag(&name)) {
        array_delete(&name);
        lexer->result_symbol = VOID_TAG_NAME;
        return true;
    }

    if (valid_symbols[TABLE_SECTION_START] && scanner->tag_stack.size > 0 &&
        tag_name_equals_literal(array_back(&scanner->tag_stack), "table") &&
        (tag_name_equals_literal(&name, "tbody") || tag_name_equals_literal(&name, "tfoot"))) {
        lexer->result_symbol = TABLE_SECTION_START;
    } else if (tag_name_equals_literal(&name, "script")) {
        lexer->result_symbol = SCRIPT_START_TAG_NAME;
    } else if (tag_name_equals_literal(&name, "style")) {
        lexer->result_symbol = STYLE_START_TAG_NAME;
    } else {
        lexer->result_symbol = START_TAG_NAME;
    }
    array_push(&scanner->tag_stack, name);
    return true;
}

void *tree_sitter_razor_external_scanner_create() {
    Scanner *scanner = ts_calloc(1, sizeof(Scanner));
    array_init(&scanner->interpolation_stack);
    array_init(&scanner->tag_stack);
    return scanner;
}

void tree_sitter_razor_external_scanner_destroy(void *payload) {
    Scanner *scanner = (Scanner *)payload;
    clear_tag_stack(scanner);
    array_delete(&scanner->tag_stack);
    array_delete(&scanner->interpolation_stack);
    ts_free(scanner);
}

unsigned tree_sitter_razor_external_scanner_serialize(void *payload, char *buffer) {
    Scanner *scanner = (Scanner *)payload;

    if (scanner->interpolation_stack.size > UINT8_MAX ||
        scanner->interpolation_stack.size * 4 + 6 > TREE_SITTER_SERIALIZATION_BUFFER_SIZE) {
        return 0;
    }

    unsigned size = 0;

    buffer[size++] = (char)scanner->quote_count;
    buffer[size++] = (char)scanner->interpolation_stack.size;

    for (unsigned i = 0; i < scanner->interpolation_stack.size; i++) {
        Interpolation interpolation = scanner->interpolation_stack.contents[i];
        buffer[size++] = (char)interpolation.dollar_count;
        buffer[size++] = (char)interpolation.open_brace_count;
        buffer[size++] = (char)interpolation.quote_count;
        buffer[size++] = (char)interpolation.string_type;
    }

    uint16_t serialized_tag_count = 0;
    uint16_t tag_count = scanner->tag_stack.size > UINT16_MAX ? UINT16_MAX : scanner->tag_stack.size;
    unsigned serialized_tag_count_index = size;
    size += sizeof(serialized_tag_count);
    memcpy(&buffer[size], &tag_count, sizeof(tag_count));
    size += sizeof(tag_count);

    for (; serialized_tag_count < tag_count; serialized_tag_count++) {
        unsigned i = serialized_tag_count;
        unsigned name_length = scanner->tag_stack.contents[i].size;
        if (name_length > UINT8_MAX || size + name_length + 1 > TREE_SITTER_SERIALIZATION_BUFFER_SIZE) break;
        buffer[size++] = (char)name_length;
        if (name_length > 0) memcpy(&buffer[size], scanner->tag_stack.contents[i].contents, name_length);
        size += name_length;
    }
    memcpy(&buffer[serialized_tag_count_index], &serialized_tag_count, sizeof(serialized_tag_count));

    return size;
}

void tree_sitter_razor_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
    Scanner *scanner = (Scanner *)payload;

    scanner->quote_count = 0;
    array_clear(&scanner->interpolation_stack);
    clear_tag_stack(scanner);
    unsigned size = 0;

    if (length > 0) {
        if (length < 6) return;
        scanner->quote_count = (unsigned char)buffer[size++];
        unsigned interpolation_count = (unsigned char)buffer[size++];
        if (size + interpolation_count * 4 + 4 > length) return;
        scanner->interpolation_stack.size = interpolation_count;
        array_reserve(&scanner->interpolation_stack, scanner->interpolation_stack.size);

        for (unsigned i = 0; i < scanner->interpolation_stack.size; i++) {
            Interpolation interpolation = {0};
            interpolation.dollar_count = buffer[size++];
            interpolation.open_brace_count = buffer[size++];
            interpolation.quote_count = buffer[size++];
            interpolation.string_type = (unsigned char)buffer[size++];
            scanner->interpolation_stack.contents[i] = interpolation;
        }

        uint16_t serialized_tag_count = 0;
        uint16_t tag_count = 0;
        memcpy(&serialized_tag_count, &buffer[size], sizeof(serialized_tag_count));
        size += sizeof(serialized_tag_count);
        memcpy(&tag_count, &buffer[size], sizeof(tag_count));
        size += sizeof(tag_count);
        if (serialized_tag_count > tag_count) return;
        array_reserve(&scanner->tag_stack, tag_count);
        for (unsigned i = 0; i < serialized_tag_count; i++) {
            if (size >= length) {
                clear_tag_stack(scanner);
                return;
            }
            unsigned name_length = (unsigned char)buffer[size++];
            if (size + name_length > length) {
                clear_tag_stack(scanner);
                return;
            }
            TagName name = array_new();
            array_reserve(&name, name_length);
            name.size = name_length;
            if (name_length > 0) memcpy(name.contents, &buffer[size], name_length);
            size += name_length;
            array_push(&scanner->tag_stack, name);
        }
        for (unsigned i = serialized_tag_count; i < tag_count; i++) {
            TagName name = array_new();
            array_push(&scanner->tag_stack, name);
        }
    }
}

static bool scan_table_end(TSLexer *lexer) {
    return scan_word(lexer, "/table") && (lexer->lookahead == '>' || iswspace(lexer->lookahead));
}

// Without this, the C# comment extra would consume "// text</p>" together with the closing tag.
static void scan_slashes_in_markup(TSLexer *lexer) {
    if (!scan_word(lexer, "//")) return;
    while (!lexer->eof(lexer) && lexer->lookahead != '\n' && lexer->lookahead != '\r' &&
           lexer->lookahead != '<' && lexer->lookahead != '>' && lexer->lookahead != '@' && lexer->lookahead != '&' &&
           lexer->lookahead != '"' && lexer->lookahead != '\'') {
        advance(lexer);
    }
    lexer->mark_end(lexer);
}

// A Razor implicit expression continues only through '.', '?.', '?[', '!' before an accessor, '(' and '['.
static bool continues_expression(TSLexer *lexer, int32_t first) {
    if (first == '.') return is_identifier_start(lexer->lookahead);
    if (first == '!') {
        while (lexer->lookahead == '!') advance(lexer);
        if (lexer->lookahead == '.' || lexer->lookahead == '[' || lexer->lookahead == '(') return true;
        if (lexer->lookahead != '?') return false;
        advance(lexer);
    }
    return lexer->lookahead == '.' || lexer->lookahead == '[';
}

static bool scan_type_arguments_before_call(TSLexer *lexer) {
    while (is_identifier_start(lexer->lookahead) || is_digit(lexer->lookahead) || lexer->lookahead == '.' ||
           lexer->lookahead == ',' || lexer->lookahead == ' ' || lexer->lookahead == '?' || lexer->lookahead == '<') {
        advance(lexer);
    }
    if (lexer->lookahead != '>') return false;
    while (lexer->lookahead == '>') advance(lexer);
    return lexer->lookahead == '(';
}

// Razor reads '@' as text when it is doubled, before a digit, or between two letters or digits.
// An angle bracket is text only if the closing quote or a transition follows on the same line, or if it
// cannot belong to a tag. This keeps error recovery local when the closing quote is missing.
static bool scan_attribute_text(TSLexer *lexer, const bool *valid_symbols, int32_t quote, bool is_tail) {
    bool allows_expression = !is_tail && valid_symbols[INTERPOLATION_REGULAR_START];
    bool has_text = false;
    bool has_at = false;
    bool bracket_pending = false;
    int32_t previous = 0;

    if (is_tail) {
        int32_t first = lexer->lookahead;
        if (first == '(' || first == '[') return false;
        if (first == '.' || first == '?' || first == '!' || first == '<') {
            lexer->mark_end(lexer);
            advance(lexer);
            if (first == '<' ? scan_type_arguments_before_call(lexer) : continues_expression(lexer, first)) return false;
            has_text = true;
            bracket_pending = first == '<';
        }
    }

    while (!lexer->eof(lexer) && lexer->lookahead != quote) {
        int32_t current = lexer->lookahead;
        if (current == '@') {
            if (has_text) lexer->mark_end(lexer);
            advance(lexer);
            if (lexer->lookahead == '@') {
                advance(lexer);
            } else if (!is_digit(lexer->lookahead) && !(iswalnum(previous) && iswalnum(lexer->lookahead))) {
                if (has_text) return true;
                lexer->mark_end(lexer);
                return finish_razor_marker(lexer, valid_symbols);
            }
            has_at = true;
        } else if (current == '<' || current == '>') {
            if (!bracket_pending) lexer->mark_end(lexer);
            advance(lexer);
            if (lexer->lookahead != ' ' && lexer->lookahead != '=') bracket_pending = true;
        } else {
            if (bracket_pending && (current == '\n' || current == '\r')) return has_text && !allows_expression;
            advance(lexer);
        }
        has_text = true;
        previous = current;
    }

    if (lexer->eof(lexer) && bracket_pending) return has_text && !allows_expression;
    if (!has_text || (allows_expression && !has_at)) return false;
    lexer->mark_end(lexer);
    return true;
}

static bool scan_implicit_end(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    lexer->result_symbol = RAZOR_IMPLICIT_END;

    if (iswspace(lexer->lookahead)) {
        bool same_line = true;
        while (iswspace(lexer->lookahead)) {
            if (lexer->lookahead == '\n' || lexer->lookahead == '\r') same_line = false;
            advance(lexer);
        }
        if (lexer->lookahead == '{') return false;
        lexer->mark_end(lexer);
        if (same_line && !valid_symbols[INTERPOLATION_REGULAR_START]) scan_slashes_in_markup(lexer);
        return true;
    }

    lexer->mark_end(lexer);
    int32_t first = lexer->lookahead;
    advance(lexer);

    if (first != '<') return !continues_expression(lexer, first);

    if (valid_symbols[IMPLICIT_TABLE_SECTION_END] && lexer->lookahead == '/' && scanner->tag_stack.size > 0) {
        if (!scan_table_end(lexer)) return false;
        pop_tag(scanner);
        lexer->result_symbol = IMPLICIT_TABLE_SECTION_END;
        return true;
    }
    if (!is_tag_name_character(lexer->lookahead)) return false;
    while (is_tag_name_character(lexer->lookahead)) advance(lexer);
    if (lexer->lookahead == '>') {
        advance(lexer);
        return lexer->lookahead != '(' && lexer->lookahead != '.';
    }
    return iswspace(lexer->lookahead) || lexer->lookahead == '/';
}

bool tree_sitter_razor_external_scanner_scan(void *payload, TSLexer *lexer, const bool *valid_symbols) {
    Scanner *scanner = (Scanner *)payload;

    uint8_t brace_advanced = 0;
    uint8_t quote_count = 0;
    bool did_advance = false;

    if (valid_symbols[BASE_TYPE_OPEN] && !valid_symbols[RAW_TEXT] && lexer->lookahead == '<') {
        advance(lexer);
        lexer->result_symbol = BASE_TYPE_OPEN;
        return true;
    }

    if (!valid_symbols[RAW_TEXT]) {
        for (int symbol = DOUBLE_QUOTED_TEXT; symbol <= SINGLE_QUOTED_TAIL; symbol++) {
            if (!valid_symbols[symbol]) continue;
            lexer->result_symbol = symbol;
            return scan_attribute_text(lexer, valid_symbols, symbol <= DOUBLE_QUOTED_TAIL ? '"' : '\'',
                                       symbol == DOUBLE_QUOTED_TAIL || symbol == SINGLE_QUOTED_TAIL);
        }
    }

    if (valid_symbols[RAZOR_IMPLICIT_END] && !valid_symbols[RAW_TEXT] &&
        (iswspace(lexer->lookahead) || lexer->lookahead == '?' || lexer->lookahead == '!' ||
         lexer->lookahead == '.' || lexer->lookahead == '<')) {
        return scan_implicit_end(scanner, lexer, valid_symbols);
    }

    if (valid_symbols[RAZOR_MARKER]) {
        while (iswspace(lexer->lookahead)) skip(lexer);
        if (lexer->lookahead == '@') return scan_razor_marker(lexer, valid_symbols);
    }

    if (valid_symbols[IMPLICIT_TABLE_SECTION_END] && !valid_symbols[RAW_TEXT] && scanner->tag_stack.size > 0) {
        while (iswspace(lexer->lookahead)) skip(lexer);
        if (lexer->lookahead == '<') {
            lexer->mark_end(lexer);
            advance(lexer);
            if (!scan_table_end(lexer)) return false;
            pop_tag(scanner);
            lexer->result_symbol = IMPLICIT_TABLE_SECTION_END;
            return true;
        }
    }

    if (valid_symbols[OPT_SEMI] && valid_symbols[INTERPOLATION_REGULAR_START]) {
        return false;
    }

    if (valid_symbols[RAW_TEXT] && !valid_symbols[START_TAG_NAME] && !valid_symbols[END_TAG_NAME]) {
        return scan_raw_text(scanner, lexer);
    }

    if (valid_symbols[SELF_CLOSING_TAG_DELIMITER]) {
        while (iswspace(lexer->lookahead)) skip(lexer);
        if (lexer->lookahead != '/') return false;
        advance(lexer);
        if (lexer->lookahead != '>') return false;
        advance(lexer);
        if (scanner->tag_stack.size > 0) pop_tag(scanner);
        lexer->result_symbol = SELF_CLOSING_TAG_DELIMITER;
        return true;
    }

    if (valid_symbols[START_TAG_NAME] || valid_symbols[VOID_TAG_NAME] || valid_symbols[SCRIPT_START_TAG_NAME] ||
        valid_symbols[STYLE_START_TAG_NAME] || valid_symbols[END_TAG_NAME]) {
        return scan_markup_tag(scanner, lexer, valid_symbols);
    }

    if (valid_symbols[OPT_SEMI]) {
        lexer->result_symbol = OPT_SEMI;
        if (lexer->lookahead == ';') {
            advance(lexer);
        }
        return true;
    }

    if (valid_symbols[RAW_STRING_START]) {
        while (iswspace(lexer->lookahead)) {
            skip(lexer);
        }

        if (lexer->lookahead == '"') {
            while (lexer->lookahead == '"') {
                advance(lexer);
                quote_count++;
            }

            if (quote_count >= 3) {
                lexer->result_symbol = RAW_STRING_START;
                scanner->quote_count = quote_count;
                return true;
            }
        }
    }

    if (valid_symbols[RAW_STRING_END] && lexer->lookahead == '"') {
        while (lexer->lookahead == '"') {
            advance(lexer);
            quote_count++;
        }

        if (quote_count == scanner->quote_count) {
            lexer->result_symbol = RAW_STRING_END;
            scanner->quote_count = 0;
            return true;
        }

        did_advance = quote_count > 0;
    }

    if (valid_symbols[RAW_STRING_CONTENT]) {
        while (lexer->lookahead) {
            if (lexer->lookahead == '"') {
                lexer->mark_end(lexer);
                quote_count = 0;

                while (lexer->lookahead == '"') {
                    advance(lexer);
                    quote_count++;
                }

                if (quote_count == scanner->quote_count) {
                    lexer->result_symbol = RAW_STRING_CONTENT;
                    return true;
                }
            }
            advance(lexer);
            did_advance = true;
        }
        lexer->mark_end(lexer);
        lexer->result_symbol = RAW_STRING_CONTENT;
        return true;
    }

    if (valid_symbols[INTERPOLATION_REGULAR_START] || valid_symbols[INTERPOLATION_VERBATIM_START] ||
        valid_symbols[INTERPOLATION_RAW_START]) {
        while (iswspace(lexer->lookahead)) {
            skip(lexer);
        }

        uint8_t dollar_advanced = 0;

        bool is_verbatim = false;

        if (lexer->lookahead == '@') {
            is_verbatim = true;
            advance(lexer);
        }

        while (lexer->lookahead == '$' && quote_count == 0) {
            advance(lexer);
            dollar_advanced++;
        }

        if (dollar_advanced > 0 && (lexer->lookahead == '"' || lexer->lookahead == '@')) {
            lexer->result_symbol = INTERPOLATION_REGULAR_START;
            Interpolation interpolation = {
                .dollar_count = dollar_advanced,
                .open_brace_count = 0,
                .quote_count = 0,
                .string_type = 0,
            };

            if (is_verbatim || lexer->lookahead == '@') {
                if (lexer->lookahead == '@') {
                    advance(lexer);
                    is_verbatim = true;
                }
                lexer->result_symbol = INTERPOLATION_VERBATIM_START;
                interpolation.string_type = VERBATIM;
            }

            lexer->mark_end(lexer);
            advance(lexer);

            if (lexer->lookahead == '"' && !is_verbatim) {
                advance(lexer);
                if (lexer->lookahead == '"') {
                    lexer->result_symbol = INTERPOLATION_RAW_START;
                    interpolation.string_type |= RAW;
                    array_push(&scanner->interpolation_stack, interpolation);
                }
            } else {
                interpolation.string_type |= REGULAR;
                array_push(&scanner->interpolation_stack, interpolation);
            }

            return true;
        }
    }

    if (valid_symbols[INTERPOLATION_START_QUOTE] && scanner->interpolation_stack.size > 0) {
        Interpolation *current_interpolation = array_back(&scanner->interpolation_stack);

        if (is_verbatim(current_interpolation) || is_regular(current_interpolation)) {
            if (lexer->lookahead == '"') {
                advance(lexer);
                current_interpolation->quote_count++;
            }
        } else {
            while (lexer->lookahead == '"') {
                advance(lexer);
                current_interpolation->quote_count++;
            }
        }

        lexer->result_symbol = INTERPOLATION_START_QUOTE;
        return current_interpolation->quote_count > 0;
    }

    if (valid_symbols[INTERPOLATION_END_QUOTE] && scanner->interpolation_stack.size > 0) {
        Interpolation *current_interpolation = array_back(&scanner->interpolation_stack);

        while (lexer->lookahead == '"') {
            advance(lexer);
            quote_count++;
        }

        if (quote_count == current_interpolation->quote_count) {
            lexer->result_symbol = INTERPOLATION_END_QUOTE;
            (void)array_pop(&scanner->interpolation_stack);
            return true;
        }

        did_advance = quote_count > 0;
    }

    if (valid_symbols[INTERPOLATION_OPEN_BRACE] && scanner->interpolation_stack.size > 0) {
        Interpolation *current_interpolation = array_back(&scanner->interpolation_stack);

        while (lexer->lookahead == '{' && brace_advanced < current_interpolation->dollar_count) {
            advance(lexer);
            brace_advanced++;
        }

        if (brace_advanced > 0 && brace_advanced == current_interpolation->dollar_count &&
            (brace_advanced == 0 || lexer->lookahead != '{')) {
            current_interpolation->open_brace_count = brace_advanced;
            lexer->result_symbol = INTERPOLATION_OPEN_BRACE;
            return true;
        }
    }

    if (valid_symbols[INTERPOLATION_CLOSE_BRACE] && scanner->interpolation_stack.size > 0) {
        uint8_t brace_advanced = 0;
        Interpolation *current_interpolation = array_back(&scanner->interpolation_stack);

        while (iswspace(lexer->lookahead)) {
            advance(lexer);
        }

        while (lexer->lookahead == '}') {
            advance(lexer);
            brace_advanced++;

            if (brace_advanced == current_interpolation->open_brace_count) {
                current_interpolation->open_brace_count = 0;
                lexer->result_symbol = INTERPOLATION_CLOSE_BRACE;
                return true;
            }
        }

        return false;
    }

    if (valid_symbols[INTERPOLATION_STRING_CONTENT] && scanner->interpolation_stack.size > 0) {
        lexer->result_symbol = INTERPOLATION_STRING_CONTENT;
        Interpolation *current_interpolation = array_back(&scanner->interpolation_stack);

        while (lexer->lookahead) {
            if (is_raw(current_interpolation)) {
                if (lexer->lookahead == '"') {
                    lexer->mark_end(lexer);
                    advance(lexer);
                    if (lexer->lookahead == '"') {
                        advance(lexer);
                        uint8_t quote_advanced = 2;
                        while (lexer->lookahead == '"') {
                            quote_advanced++;
                            advance(lexer);
                        }
                        if (quote_advanced == current_interpolation->quote_count) {
                            return did_advance;
                        }
                    }
                }

                if (lexer->lookahead == '{') {
                    lexer->mark_end(lexer);

                    while (lexer->lookahead == '{' && brace_advanced < current_interpolation->open_brace_count) {
                        advance(lexer);
                        brace_advanced++;
                    }

                    if (brace_advanced == current_interpolation->open_brace_count &&
                        (brace_advanced == 0 || lexer->lookahead != '{')) {
                        return did_advance;
                    }
                }
            } else if (is_verbatim(current_interpolation)) {
                if (lexer->lookahead == '"') {
                    lexer->mark_end(lexer);
                    advance(lexer);
                    if (lexer->lookahead == '"') {
                        advance(lexer);
                        continue;
                    }
                    return did_advance;
                }

                if (lexer->lookahead == '{') {
                    lexer->mark_end(lexer);

                    while (lexer->lookahead == '{' && brace_advanced < current_interpolation->open_brace_count) {
                        advance(lexer);
                        brace_advanced++;
                    }

                    if (brace_advanced == current_interpolation->open_brace_count &&
                        (brace_advanced == 0 || lexer->lookahead != '{')) {
                        return did_advance;
                    }
                }
            } else if (is_regular(current_interpolation)) {
                if (lexer->lookahead == '\\' || lexer->lookahead == '\n' || lexer->lookahead == '"') {
                    lexer->mark_end(lexer);
                    return did_advance;
                }

                if (lexer->lookahead == '{') {
                    lexer->mark_end(lexer);

                    while (lexer->lookahead == '{' && brace_advanced < current_interpolation->open_brace_count) {
                        advance(lexer);
                        brace_advanced++;
                    }

                    if (brace_advanced == current_interpolation->open_brace_count &&
                        (brace_advanced == 0 || lexer->lookahead != '{')) {
                        return did_advance;
                    }
                }
            }

            if (lexer->lookahead != '{') {
                brace_advanced = 0;
            }
            advance(lexer);
            did_advance = true;
        }

        lexer->mark_end(lexer);
        return did_advance;
    }

    return false;
}
