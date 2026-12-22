/**
 * @file Razor grammar for tree-sitter
 * @author Tristan Knight <admin@snappeh.com>
 * @license MIT
 */

/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

const CSHARP = require("tree-sitter-c-sharp/grammar").default;

const razorTransition = (value) => token(seq("@", value));
const razorKeywordTransition = ($, value) =>
  seq($._razor_marker, token.immediate(value));

module.exports = grammar(CSHARP, {
  name: "razor",

  externals: ($, previous) => [
    ...previous,
    $._html_attribute_tail_text,
    $._start_tag_name,
    $._void_tag_name,
    $._script_start_tag_name,
    $._style_start_tag_name,
    $._end_tag_name,
    $._self_closing_tag_delimiter,
    $._raw_text,
    $._razor_marker,
    $._razor_implicit_end,
    $._base_type_open,
    $._implicit_table_section_end,
    $._table_section_start,
  ],

  extras: ($) => [$.razor_comment, $.comment, /\s+/],

  conflicts: ($, o) => [
    [$._html_attribute_value],
    [$.lvalue_expression, $.non_lvalue_expression],
    [$.lvalue_expression, $.non_lvalue_expression, $._razor_unquoted_attribute_expression],
    [$.razor_explicit_expression, $._expression_statement_expression],
    [$._expression_statement_expression, $._razor_unquoted_attribute_expression],
    [$.lvalue_expression, $._razor_unquoted_attribute_expression],
    [$._simple_name, $._razor_unquoted_attribute_expression],

    [
      $.preproc_if,
      $.preproc_if_in_top_level,
      $.preproc_if_in_expression,
      $.preproc_if_in_attribute_list,
    ],
    [$.preproc_if, $.preproc_if_in_top_level],
    [$.preproc_if, $.preproc_if_in_top_level, $.preproc_if_in_expression],
    [$.preproc_if, $.preproc_if_in_top_level, $.preproc_if_in_attribute_list],
    [
      $.preproc_else,
      $.preproc_else_in_top_level,
      $.preproc_else_in_expression,
      $.preproc_else_in_attribute_list,
    ],
    [$.declaration, $.preproc_if_in_top_level],
    [$.type_declaration, $.declaration],
    [$.method_declaration, $._local_function_declaration],
    [$.declaration, $.preproc_else_in_top_level],
    [
      $.preproc_elif,
      $.preproc_elif_in_top_level,
      $.preproc_elif_in_expression,
      $.preproc_elif_in_attribute_list,
    ],

    [$.destructor_declaration, $._simple_name],

    [$.initializer_expression, $.razor_block],
    [$.field_declaration, $.local_declaration_statement],
    ...o,
  ],

  rules: {
    compilation_unit: ($) =>
      seq(
        repeat($._directive),
        repeat(choice($._node, $.razor_block)),
      ),

    _directive: ($) =>
      choice(
        $.shebang_directive,
        $.razor_page_directive,
        $.razor_using_directive,
        $.razor_model_directive,
        $.razor_rendermode_directive,
        $.razor_inject_directive,
        $.razor_implements_directive,
        $.razor_layout_directive,
        $.razor_inherits_directive,
        $.razor_attribute_directive,
        $.razor_typeparam_directive,
        $.razor_namespace_directive,
        $.razor_preservewhitespace_directive,
        $.razor_addtaghelper_directive,
        $.razor_removetaghelper_directive,
        $.razor_taghelperprefix_directive,
      ),

    _csharp_nodes: ($) =>
      choice(
        $.statement,
        $._node,
        $._csharp_directive,
      ),

    local_declaration_statement: ($, previous) =>
      choice(previous, alias($._conditional_declaration, $.variable_declaration)),

    _conditional_declaration: ($) =>
      seq(
        field("type", $.type),
        alias($._conditional_declarator, $.variable_declarator),
      ),
    _conditional_declarator: ($) =>
      seq(field("name", $.identifier), "=", alias($._conditional_initializer, $.preproc_if)),
    _conditional_initializer: ($) =>
      seq(
        alias(new RegExp("#[ \t]*if"), "#if"),
        field("condition", $._preproc_expression),
        /\n/,
        $.expression,
        ";",
        alias(new RegExp("#[ \t]*endif"), "#endif"),
      ),

    declaration_list: ($) =>
      seq("{", repeat(choice($.declaration, $._csharp_directive)), "}"),

    _csharp_directive: ($) =>
      choice(
        $.preproc_region,
        $.preproc_endregion,
        $.preproc_line,
        $.preproc_pragma,
        $.preproc_nullable,
        $.preproc_error,
        $.preproc_warning,
        $.preproc_define,
        $.preproc_undef,
      ),

    block: ($) => seq("{", repeat($._csharp_nodes), "}"),

    _node: ($) =>
      prec.right(
        choice(
          $.razor_escape,
          $.razor_if,
          $.razor_switch,
          $.razor_for,
          $.razor_foreach,
          $.razor_while,
          $.razor_do_while,
          $.razor_try,
          $.explicit_line_transition,
          $._razor_implicit_expression,
          $.razor_explicit_expression,
          $.razor_section,
          $.razor_compound_using,
          $.razor_lock,
          $.element,
          $.html_comment,
          $.doctype,
          $.html_entity,
          $._html_text,
        ),
      ),

    razor_escape: ($) =>
      prec.right(
        seq(
          alias(/@{2}/, "at_at_escape"),
          optional(alias($._html_text, $.element)),
        ),
      ),

    razor_page_directive: ($) =>
      seq(
        alias(razorKeywordTransition($, "page"), "at_page"),
        optional($.string_literal),
      ),
    razor_using_directive: ($) =>
      seq(
        alias(razorKeywordTransition($, "using"), "at_using"),
        choice(
          seq(optional("unsafe"), field("name", $.identifier), "=", $.type),
          seq(optional("static"), optional("unsafe"), $._name),
        ),
        optional(";"),
      ),
    razor_model_directive: ($) =>
      seq(
        alias(razorKeywordTransition($, "model"), "at_model"),
        field("name", $._name),
      ),
    razor_preservewhitespace_directive: ($) =>
      seq(
        alias(
          razorKeywordTransition($, "preservewhitespace"),
          "at_preservewhitespace",
        ),
        $.boolean_literal,
      ),
    razor_attribute_directive: ($) =>
      seq(
        alias(
          razorKeywordTransition($, "attribute"),
          "at_attribute",
        ),
        $.attribute_list,
      ),
    razor_implements_directive: ($) =>
      seq(
        alias(
          razorKeywordTransition($, "implements"),
          "at_implements",
        ),
        field("name", $._name),
      ),
    razor_layout_directive: ($) =>
      seq(
        alias(razorKeywordTransition($, "layout"), "at_layout"),
        field("name", $._name),
      ),
    razor_inherits_directive: ($) =>
      seq(
        alias(
          razorKeywordTransition($, "inherits"),
          "at_inherits",
        ),
        field("name", $._inherits_name),
      ),
    _inherits_name: ($) =>
      choice(
        $._name,
        alias($._generic_base, $.generic_name),
        alias($._qualified_base, $.qualified_name),
      ),
    _qualified_base: ($) =>
      seq(
        field("qualifier", choice(
          alias($._generic_base, $.generic_name),
          alias($._qualified_base, $.qualified_name),
        )),
        ".",
        field("name", $._simple_name),
      ),
    _generic_base: ($) =>
      seq($.identifier, alias($._base_type_arguments, $.type_argument_list)),
    _base_type_arguments: ($) =>
      seq(
        alias($._base_type_open, "<"),
        choice(repeat(","), seq($.type, repeat(seq(",", $.type)))),
        ">",
      ),
    razor_typeparam_directive: ($) =>
      seq(
        alias(
          razorKeywordTransition($, "typeparam"),
          "at_typeparam",
        ),
        field("name", $.identifier),
        optional($.type_parameter_constraints_clause),
      ),
    razor_inject_directive: ($) =>
      seq(
        alias(razorKeywordTransition($, "inject"), "at_inject"),
        $.variable_declaration,
        optional(";"),
      ),
    razor_namespace_directive: ($) =>
      prec(
        1,
        seq(
          alias(
            razorKeywordTransition($, "namespace"),
            "at_namespace",
          ),
          choice($.identifier, $.qualified_name),
        ),
      ),
    razor_rendermode_directive: ($) =>
      seq(
        alias(
          razorKeywordTransition($, "rendermode"),
          "at_rendermode",
        ),
        $.razor_rendermode,
      ),
    razor_rendermode: ($) =>
      prec(
        1,
        choice(
          $.razor_explicit_expression,
          $._razor_implicit_expression,
          $.member_access_expression,
          $.identifier,
        ),
      ),

    switch_section: ($) =>
      prec.left(seq(
        choice(
          seq("case", choice($.expression, seq($.pattern, optional($.when_clause)))),
          "default",
        ),
        ":",
        repeat($._csharp_nodes),
      )),

    conditional_expression: ($) =>
      prec.right(2, seq(
        field("condition", $.expression),
        "?",
        field("consequence", choice($.expression, $.razor_template)),
        ":",
        field("alternative", choice($.expression, $.razor_template)),
      )),

    switch_expression_arm: ($) =>
      seq(
        $.pattern,
        optional($.when_clause),
        "=>",
        choice($.expression, $.razor_template),
      ),

    arrow_expression_clause: ($) =>
      seq("=>", choice($.expression, $.razor_template)),

    lvalue_expression: ($, previous) =>
      choice(previous, $.conditional_access_expression),

    lambda_expression: ($) =>
      prec(-1, seq(
        $._lambda_expression_init,
        "=>",
        field("body", choice($.block, $.expression, $.razor_template)),
      )),

    return_statement: ($) =>
      seq("return", optional(choice($.expression, $.razor_template)), ";"),

    variable_declarator: ($) =>
      seq(
        choice(field("name", $.identifier), $.tuple_pattern),
        optional($.bracketed_argument_list),
        optional(seq("=", choice($.expression, $.razor_template))),
      ),

    argument: ($) =>
      prec(
        1,
        seq(
          optional(seq(field("name", $.identifier), ":")),
          optional(choice("ref", "out", "in")),
          choice($.expression, $.declaration_expression, $.razor_template),
        ),
      ),

    razor_template: ($) =>
      seq(
        alias(razorTransition("<"), "at_template"),
        alias($._razor_template_element, $.element),
      ),

    _razor_template_element: ($) =>
      choice(
        seq(
          $._start_tag_name,
          optional($._html_attributes),
          ">",
          optional($._element_content),
          "</",
          $._end_tag_name,
          ">",
        ),
        seq(
          $._start_tag_name,
          optional($._html_attributes),
          $._self_closing_tag_delimiter,
        ),
        seq(
          $._void_tag_name,
          optional($._html_attributes),
          choice(">", "/>"),
        ),
        seq(
          choice($._script_start_tag_name, $._style_start_tag_name),
          optional($._html_attributes),
          ">",
          optional($._raw_text),
          "</",
          $._end_tag_name,
          ">",
        ),
      ),

    _taghelper_target: ($) =>
      seq(
        choice(
          $._name,
          seq(optional(seq($._name, ".")), alias("*", $.taghelper_wildcard)),
        ),
        ",",
        field("assembly", $._name),
      ),
    razor_addtaghelper_directive: ($) =>
      seq(
        alias(
          razorKeywordTransition($, "addTagHelper"),
          "at_addtaghelper",
        ),
        choice($.string_literal, $._taghelper_target),
      ),
    razor_removetaghelper_directive: ($) =>
      seq(
        alias(
          razorKeywordTransition($, "removeTagHelper"),
          "at_removetaghelper",
        ),
        choice($.string_literal, $._taghelper_target),
      ),
    razor_taghelperprefix_directive: ($) =>
      seq(
        alias(
          razorKeywordTransition($, "tagHelperPrefix"),
          "at_taghelperprefix",
        ),
        choice($.string_literal, $.identifier),
      ),

    razor_block: ($) =>
      prec.left(
        choice(
          seq(
            alias(razorTransition("{"), "at_block"),
            repeat(choice($.declaration, $._csharp_nodes)),
            "}",
          ),
          seq(
            alias(
              choice(
                razorKeywordTransition($, "code"),
                razorKeywordTransition($, "functions"),
              ),
              "at_block",
            ),
            "{",
            repeat(choice($.declaration, $._csharp_nodes)),
            "}",
          ),
        ),
      ),

    razor_explicit_expression: ($) =>
      prec.right(
        seq(
          alias($._razor_marker, "at_explicit"),
          alias($._razor_parenthesized_expression, $.parenthesized_expression),
        ),
      ),

    _razor_parenthesized_expression: ($) =>
      prec.right(seq(token.immediate("("), $.expression, ")")),

    razor_implicit_expression: ($) =>
      seq(
        alias($._razor_marker, "at_implicit"),
        choice(prec.left($.expression), prec.right(alias(token.immediate("code"), $.identifier))),
      ),

    _razor_implicit_expression: ($) =>
      seq($.razor_implicit_expression, optional($._razor_implicit_end)),

    razor_lock: ($) =>
      seq(
        alias(razorKeywordTransition($, "lock"), "at_lock"),
        "(",
        $.expression,
        ")",
        "{",
        $._blended_content,
        "}",
      ),

    razor_compound_using: ($) =>
      seq(
        alias(razorKeywordTransition($, "using"), "at_using"),
        "(",
        choice(
          alias($.using_variable_declaration, $.variable_declaration),
          $.expression,
        ),
        ")",
        "{",
        $._blended_content,
        "}",
      ),

    razor_if: ($) =>
      seq(
        alias(razorKeywordTransition($, "if"), "at_if"),
        $.razor_condition,
        seq("{", $._blended_content, "}"),
        repeat(choice($.razor_else_if, $.razor_else)),
      ),

    razor_try: ($) =>
      prec.right(
        seq(
          alias(razorKeywordTransition($, "try"), "at_try"),
          "{",
          $._blended_content,
          "}",
          repeat(choice($.razor_catch, $.razor_finally)),
        ),
      ),

    razor_catch: ($) =>
      seq(
        token(prec(10, "catch")),
        repeat(choice($.catch_declaration, $.catch_filter_clause)),
        "{",
        $._blended_content,
        "}",
      ),

    razor_finally: ($) =>
      seq(
        token(prec(10, "finally")),
        "{",
        $._blended_content,
        "}"
      ),

    razor_else_if: ($) =>
      seq(
        token(prec(10, "else")),
        "if",
        $.razor_condition,
        "{",
        $._blended_content,
        "}"
      ),

    razor_else: ($) =>
      seq(
        token(prec(10, "else")),
        "{",
        $._blended_content,
        "}"
      ),

    razor_switch: ($) =>
      seq(
        alias(razorKeywordTransition($, "switch"), "at_switch"),
        $.razor_condition,
        "{",
        repeat(choice($.razor_switch_case, $.razor_switch_default)),
        "}",
      ),

    razor_condition: ($) => prec(10, seq("(", $.expression, ")")),

    razor_switch_case: ($) =>
      prec.left(
        seq(
          "case",
          $.razor_case_condition,
          ":",
          optional($._blended_content),
          optional("break;"),
        ),
      ),

    razor_switch_default: ($) =>
      prec.right(seq("default", ":", $._blended_content, optional("break;"))),

    razor_case_condition: ($) =>
      choice($.expression, seq($.pattern, optional($.when_clause))),

    _razor_for_initializer: ($) =>
      seq(
        alias(razorKeywordTransition($, "for"), "at_for"),
        "(",
        field(
          "initializer",
          optional(choice($.variable_declaration, $.expression)),
        ),
        ";",
        field("condition", optional($.expression)),
        ";",
        field("update", optional($.expression)),
        ")",
      ),

    razor_for: ($) =>
      seq(
        $._razor_for_initializer,
        "{",
        field("body", $._blended_content),
        "}",
      ),

    _blended_content: ($) =>
      repeat1(
        prec(
          10,
          choice(
            $._node,
            $.razor_block,
            $.explicit_line_transition,
            $.statement,
            $.comment,
          ),
        ),
      ),

    _razor_foreach_initializer: ($) =>
      seq(
        alias(
          razorKeywordTransition($, "foreach"),
          "at_foreach",
        ),
        "(",
        choice(
          seq(
            field("type", $.type),
            field("left", choice($.identifier, $.tuple_pattern)),
          ),
          field("left", $.expression),
        ),
        "in",
        field("right", $.expression),
        ")",
      ),

    razor_foreach: ($) =>
      seq(
        $._razor_foreach_initializer,
        "{",
        field("body", $._blended_content),
        "}",
      ),

    razor_while: ($) =>
      seq(
        alias(razorKeywordTransition($, "while"), "at_while"),
        $.razor_condition,
        "{",
        $._blended_content,
        "}",
      ),

    _razor_while_condition: ($) => seq("while", $.razor_condition),

    razor_do_while: ($) =>
      seq(
        alias(razorKeywordTransition($, "do"), "at_do"),
        "{",
        $._blended_content,
        "}",
        $._razor_while_condition,
        ";",
      ),

    razor_section: ($) =>
      seq(
        alias(
          razorKeywordTransition($, /section\s+/),
          "at_section",
        ),
        $.identifier,
        "{",
        repeat(choice(
          $._node,
          $.razor_block,
          token(prec(1, /[^@<>{}\s.(\[?!][^@<>{}]*/)),
        )),
        "}",
      ),

    explicit_line_transition: ($) =>
      prec.left(
        seq(
          alias("@:", "at_colon_transition"),
          alias(token(prec(1, /[^\n\r]+/)), $.element),
        ),
      ),

    razor_comment: (_) => token(seq("@*", /([^*]|\*+[^*@])*/, /\*+@/)),
    razor_attribute_name: ($) =>
      seq(
        $._razor_marker,
        seq(
          choice(
            "attributes",
            token(prec(10, /bind(-[A-Za-z_][A-Za-z0-9_]*)?/)),
            token(prec(10, /on[a-z]+(\.[a-z][a-z0-9_-]*)*/i)),
            "key",
            "ref",
            "rendermode",
          ),
          optional($.razor_attribute_modifier),
        ),
      ),

    razor_attribute_modifier: (_) =>
      choice(
        ":culture",
        ":preventDefault",
        ":stopPropagation",
        ":event",
        ":format",
        ":get",
        ":set",
        ":after",
      ),

    html_comment: ($) => seq("<!--", optional($._html_comment_text), "-->"),
    _html_comment_text: (_) => token(/([^-]|-[^-]|--[^>])+/),

    // HTML Base Definitions
    _tag_name: (_) => /[a-zA-Z0-9_:-]+(?:\.[a-zA-Z0-9_:-]+)*/,
    doctype: (_) => token(seq(/<!DOCTYPE/i, /\s+/, /[^>]+/, ">")),
    html_entity: (_) =>
      token(/&(?:[A-Za-z][A-Za-z0-9]+|#[0-9]+|#x[0-9A-Fa-f]+);/),
    _html_attribute_name: (_) => /[_a-z][_a-zA-Z0-9-:]*/,
    _boolean_html_attribute: (_) => /[_a-z][_a-zA-Z0-9-:]*/,
    _component_attribute_name: (_) => /[A-Z][a-zA-Z0-9-:]*/,
    _component_attribute_text: (_) => /[^"@]+/,
    _component_type_attribute_name: (_) =>
      token(prec(1, /T[A-Z][a-zA-Z0-9]*/)),
    _component_type_attribute_value: ($) =>
      choice(
        seq('"', prec.dynamic(3, $.type), '"'),
        prec.dynamic(3, $.type),
        seq(
          '"',
          choice(
            $.razor_explicit_expression,
            $._razor_implicit_expression,
            alias($._razor_predefined_type, $.razor_implicit_expression),
            $.invocation_expression,
          ),
          '"',
        ),
      ),
    _razor_predefined_type: ($) =>
      seq(alias($._razor_marker, "at_implicit"), $.predefined_type),
    _html_attribute_value: ($) =>
      choice(
        seq("'", repeat(choice(
          $.razor_explicit_expression,
          $._razor_implicit_expression,
          token.immediate(/[^'<>@]+/),
        )), "'"),
        alias($._razor_unquoted_attribute_expression, $.razor_implicit_expression),
        $.razor_explicit_expression,
        seq(
          $._unquoted_html_attribute_value,
          optional(alias($._razor_unquoted_attribute_expression, $.razor_implicit_expression)),
        ),
        token(prec(2, /"[^"@]*@[0-9]+(\.[0-9]+)+[^"@]*"/)),
        token(prec(2, /"[^"@]*[<>][^"@]*"/)),
        seq(
          '"',
          optional(token(prec(1, /[^<>"@]+/))),
          repeat(choice(
            seq($.razor_if, optional(token.immediate(/[^"<>@]+/))),
            seq($.razor_explicit_expression, optional(token.immediate(/[^"<>@]+/))),
            seq($.razor_implicit_expression, optional(choice(
              $._html_attribute_tail_text,
              token.immediate(/\?[^.\[@"<>][^"<>@]*/),
              token.immediate(/[^"<>@.(\[?!][^"<>@]*/),
            ))),
          )),
          '"',
        ),
      ),
    _unquoted_html_attribute_value: (_) => token(/[^\s"'=<>`@]+/),
    _razor_unquoted_attribute_expression: ($) =>
      seq(
        alias($._razor_marker, "at_implicit"),
        prec.left(
          choice(
            $.invocation_expression,
            $.member_access_expression,
            $.element_access_expression,
            $.conditional_access_expression,
            alias("this", $.identifier),
            $.identifier,
          ),
        ),
        optional(token.immediate(prec(20, /[ \t\r\n]+/))),
      ),
    _html_text: (_) => token(prec(-1, /[^<>&@\s]([^<>&@]*[^<>&@\s])?/)),
    _attribute_reference: ($) =>
      choice(
        alias("this", $.identifier),
        $.identifier,
        alias($._attribute_member, $.member_access_expression),
        alias($._attribute_index, $.element_access_expression),
      ),
    _attribute_member: ($) =>
      seq(field("expression", $._attribute_reference), ".", field("name", $.identifier)),
    _attribute_index: ($) =>
      seq(field("expression", $._attribute_reference), field("subscript", $.bracketed_argument_list)),

    razor_attribute_value: ($) =>
      choice(
        seq(
          "'",
          choice(
            $.razor_explicit_expression,
            $._razor_implicit_expression,
            $.expression,
          ),
          "'",
        ),
        seq(
          '"',
          optional($.modifier),
          choice(
            $.razor_explicit_expression,
            $._razor_implicit_expression,
            $.expression,
          ),
          '"',
        ),
        choice(
          $.razor_explicit_expression,
          alias($._razor_unquoted_attribute_expression, $.razor_implicit_expression),
          $._attribute_reference,
        ),
      ),

    _html_attribute: ($) =>
      seq($._html_attribute_name, "=", $._html_attribute_value),

    component_attribute_value: ($) =>
      choice(
        token(prec(20, choice('""', '"$"', /"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]+"/))),
        seq("'", token.immediate(/[^'<>@]+/), "'"),
        choice(
          $.razor_explicit_expression,
          alias($._razor_unquoted_attribute_expression, $.razor_implicit_expression),
          $._attribute_reference,
          seq(optional("-"), $.integer_literal),
        ),
        seq(
          '"',
          choice(
            $.razor_explicit_expression,
            $._razor_implicit_expression,
            prec.dynamic(2, $.expression),
          ),
          '"',
        ),
        seq(
          '"',
          $._component_attribute_text,
          repeat1(
            choice(
              $.razor_explicit_expression,
              $._razor_implicit_expression,
              $._html_attribute_tail_text,
              token.immediate(/\?[^.\[@"<>][^"<>@]*/),
            ),
          ),
          '"',
        ),
        seq('"', $._component_attribute_text, '"'),
      ),

    component_attribute: ($) =>
      choice(
        seq(
          $._component_type_attribute_name,
          optional(
            seq(
              "=",
              alias(
                $._component_type_attribute_value,
                $.component_attribute_value,
              ),
            ),
          ),
        ),
        seq(
          $._component_attribute_name,
          optional(seq("=", $.component_attribute_value)),
        ),
      ),

    _razor_bind_format_attribute_name: ($) =>
      prec(
        1,
        seq(
          $._razor_marker,
          token(prec(10, /bind(-[A-Za-z_][A-Za-z0-9_]*)?/)),
          alias(":format", $.razor_attribute_modifier),
        ),
      ),
    _razor_bind_format_attribute_value: ($) =>
      seq('"', optional($.razor_attribute_text), '"'),
    razor_attribute_text: (_) => /[^"@]+/,

    _form_name: ($) => razorKeywordTransition($, "formname"),
    _form_name_value: ($) =>
      choice(
        seq('"', choice($.razor_attribute_text, $.razor_explicit_expression, $._razor_implicit_expression), '"'),
        seq("'", choice(/[^'@]+/, $.razor_explicit_expression, $._razor_implicit_expression), "'"),
        alias($._razor_unquoted_attribute_expression, $.razor_implicit_expression),
        $.razor_explicit_expression,
        $._attribute_reference,
      ),

    razor_html_attribute: ($) =>
      choice(
        seq(
          alias($._form_name, $.razor_attribute_name),
          optional(seq("=", alias($._form_name_value, $.razor_attribute_value))),
        ),
        prec.dynamic(
          3,
          seq(
            alias(
              $._razor_bind_format_attribute_name,
              $.razor_attribute_name,
            ),
            optional(
              seq(
                "=",
                alias(
                  $._razor_bind_format_attribute_value,
                  $.razor_attribute_value,
                ),
              ),
            ),
          ),
        ),
        seq(
          $.razor_attribute_name,
          optional(seq("=", $.razor_attribute_value)),
        ),
      ),

    _html_attributes: ($) =>
      repeat1(
        choice(
          $._html_attribute,
          $._boolean_html_attribute,
          $.razor_html_attribute,
          $.component_attribute,
        ),
      ),

    _element_content: ($) =>
      repeat1(
        choice(
          ">",
          "&",
          "...",
          $.razor_block,
          $._node,
        ),
      ),

    _normal_element: ($) =>
      seq(
        "<",
        $._start_tag_name,
        optional($._html_attributes),
        ">",
        optional($._element_content),
        "</",
        $._end_tag_name,
        ">",
      ),

    _table_section: ($) =>
      seq(
        "<",
        $._table_section_start,
        optional($._html_attributes),
        ">",
        optional($._element_content),
        choice(seq("</", $._end_tag_name, ">"), $._implicit_table_section_end),
      ),

    _self_closing_element: ($) =>
      seq(
        "<",
        choice($._start_tag_name, $._table_section_start),
        optional($._html_attributes),
        $._self_closing_tag_delimiter,
      ),

    _void_element: ($) =>
      seq(
        "<",
        $._void_tag_name,
        optional($._html_attributes),
        choice(">", "/>"),
      ),

    _raw_text_element: ($) =>
      seq(
        "<",
        choice(
          $._script_start_tag_name,
          $._style_start_tag_name,
        ),
        optional($._html_attributes),
        ">",
        optional($._raw_text),
        "</",
        $._end_tag_name,
        ">",
      ),

    element: ($) =>
      choice(
        $._normal_element,
        $._table_section,
        $._self_closing_element,
        $._void_element,
        $._raw_text_element,
      ),
  },
});
