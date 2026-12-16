This file defines which features the project has and why they exist. How those features work belongs to [behaviors.md](behaviors.md) and this file will never need anything from there to communicate the anything defined here.

The objectives are written loosely, as wishes, as concepts, as features, that should be available in the project. All objectives should be possible to coexist at the same time.

# Context the project fits in.

There is a game style called "choose your own adventure" (CYOA) which lets players select options from a given set of options defined by the game designer. They are usually made as image files containing texts and images explaining how the game works and which choices are available. Some games are big and complex and players get lost on the interactions between the choices and forget the choices they made. Some frameworks for building interactive games exist but they force the visual design to be in a specific way, only allowing visual changes to elements instead of the whole game layout.


# Objectives

1. This project will provide CYOA designers an easy way to produce an interactive CYOA and still allows them to freely  create their own visual aesthetic layout. It will allow players to select, or deselect, their choices by clicking on them.

2. It should be easy to download a copy of a working cyoa and execute it locally without internet.

3. It will use web technologies without requiring designers to learn JavaScript to build interactivity. Designers will have to know only HTML, CSS and this project's configurations in order to make a web page present their game with built in interactivity between choices and to allow players to mark the choices they pick as selected. Because of that, this project will be called Web Interactive CYOA (WIC).

4. To prevent designers from having to define every choice by one new HTML structure, this project will create a feature to allow HTML nodes to be reused, therefore copying that structure everywhere it is needed in the final web page so the player can see it as if they were individually defined. An HTML structure that can be invoked to be reused is called a template, because there is already a template tag in HTML. The invocation of the contents of a template, inside a web page, is considered an instance of that template and the replacement of the instance's content by the template's content is called template expansion. Instances can be inside other templates, provoking a sequence of expansions. Instance discovery happens during initial setup after HTML parsing. WIC does not automatically discover instances added by other scripts after initial setup. It is expected that each choice will be an instance of a template so it becomes easy to identify which HTML elements will be configurable for interactivity.

5. Designers may want instance of the same template to be a little different from each other. The content that is unique to each instance will be supplied by the instance itself, to replace the parts of the template that are marked to be replaced.

6. Designers use an instance's `contributions` attribute to specify the points it adds to the game's totals while selected. Points will be summed towards the same total if they belong the same counter. The counter identification is called a label, which is also its name. The points provided to one counter when a choice is selected is called a counter contribution. A choice may have more than one counter contribution but only one per counter. When a choice is deselected, its contributions are removed from their respective counters. The contribution of a counter is an expression that resolves to a number, so that includes being just a number, just a label, or a complex expressions. When there is a division, in a expression, a way of defining rounding, and the precision where the rounding should happen, should be provided. A contribution for counter A using a label for counter B means the contribution for A should use B counter's value and keep updating counter A when counter B updates. While a choice is selected, it should be marked as selected.

7. To allow mutually exclusive selection in a group of choices, and prevent players from having to deselect a selected choice before selecting another one when only one choice is permitted to be selected in a section, a list of mutual exclusion groups can be defined for an instance. It's a list of pairs of group names (also called group labels) with optional boolean expression that can turn off the participation in the paired group when that expression returns false (returns true by default if no expression is given). All other choices in each listed group gets deselected when itself becomes selected; Deselection is applied if possible, so in case a choice is frozen or is force selected, the deselection doesn't happen, breaking the exclusivity in the choices involved. The deselection of other choices and the choice being selected should happen as an atomic action, where the game state see all changes happening at the same time.

8. The `colors` configuration pairs each class name with an expression. Semicolons separate the entries. WIC applies each class to the instance when its expression is truthy.

9. To provide interactivity, each instance will be able to configure its interactive behavior by defining expressions to activate each behavior. Expressions combine arithmetic, comparisons, boolean logic, and reads of game state in order to produce interactivity between instances. A template can define the same configurations as an instance. Its attributes supply defaults to instances. An instance inherits a default only when it lacks that attribute. Designers can configure the following behaviors:
   - Selectable: allows, or disallows, the instance from being selected, by a player, based on the current game state. In order to provide a way for the designer to allow a player to pick only a maximum number of choices in a section, while the instance is deselected, its selectable expression reads each counter as its current value plus that instance’s contribution to that counter, with contribution expressions evaluated against the current game state. When a selected instance becomes not selectable it should deselect.
   - Locked: marks the instance as locked and prevents it from being selected by a player based on the current game state. When locked, instance should stay deselected.
   - Force selected: marks the instance as force selected and forces it to remain selected based on the current game state, even if locked or auto deselected states are true, and prevents it from becoming deselected by a player.
   - Frozen: marks the instance as frozen, based on the current game state, and prevents changes to its locked, force selected, and selected states. While frozen, the colors configuration cannot add or remove classes and the selectable state should resolve to false in expressions.
   - Hidden: hide the instance from player view based on the current game state.

10. The current game state can be accessed from inside expressions through:
   - Call to an instance behavior state that returns the current boolean value of that state.
   - Call to current counter values.

11. A configuration can point to other elements in the web page. To target other elements, the references should be made using the element's id, without the `#`, unless it is specified to expect a CSS selector.

12. Configurations should be saved so they can be reused independently of what happens to their definitions in the HTML, preventing them from being updated during runtime.

13. To allow parameters, inside elements attributes, to be automatically modified in a way that their definitions can be reused throughout the document and to help prevent creating conflicting IDs in an automated fashion, a way that indicates where and how these parameters should be automatically modified should be provided. Such parameters are called dynamic parameters. Scope parameters are substitutions that resolve the same value for every marked parameter in that scope. This allows designers to replicate sections where some parameter don't interact with the rest of the document even though the written definition is exactly the same elsewhere. Index parameters are substitutions that resolve to an incremented index number for every marked element in that scope. Designers can choose the initial index number for each index scope and reproduce the same sequence in another index scope elsewhere in the document. Designers choose scope IDs and parameter names that avoid unintended collisions after replacement. A designer can establish either kind of scope on an element and refer to an outer scope of the same kind. A way to define a scope region in the web page should be provided. Nested scopes should be possible and a dynamic parameter in a inner scope can refer an outer scope.

14. If the designer writes syntax mistakes in the WIC configuration or, although, correct syntax that resolve to errors, they should be informed so the errors can be solved later. The errors found should be printed in the browser console, and isolated while preserving as much valid configuration as possible. If the designer produces unstable game state, WIC will not change the configuration to produce stable, and maybe unwanted, game state. If the designer defines invalid HTML values, WIC will not identify them nor resolve them. WIC expects a responsible designer that understands WIC capabilities and limits.

15. Configuration that causes game state to keep changing without settling, including unstable choice contributions, is a designer error.

16. Designers can reuse an attribute value by copying it from an instance, a template, or an element provided by WIC through a `copy(id, attribute)` call. The arguments are a target element ID and an attribute name, both as string literals. WIC inserts the string at the call's position without adding parentheses or separators.

    A `wic-clipboard` stores strings under attribute names chosen by the designer.

    Copies can be chained. WIC resolves dynamic parameters in the receiving element's attribute, every copy address, and every incoming string using the original receiving element's scope and index values.

17. A `wic-show` element displays the current value of its expression as text. Its `colors` configuration behaves like an instance's.

18. A HTML element, with tag name being "wic-cloner", is provided and, when clicked by the player, will create an instance from a template, during page runtime, at one page location defined by a CSS selector. It can receive a limit of clones to be in the HTML document. A `wic-cloner-remover` targets a cloner to pair with it. When clicked, it can remove a configured number of the paired cloner's clones, including all of them.

19. A HTML element, with tag name being "wic-summary", is provided so it can receive a CSS selector and it will mirror all instances selected by it to its own content and makes them all hidden, unhiding each mirror when their original instance is selected. The copies are not instances, just HTML structure copies. No duplicate ids should be produced in the document in order to not conflict with the original instances.

20. A HTML element, with tag name being "wic-reset", is provided and, when clicked by the player, will reset every instance and every wic provided element to their initial state as if the page had just finished loading and configuration had just been read and applied.

21. When producing automatic IDs to elements that did not receive one from the designer, the given id should be the element tag name concatenated to an incremented number. The intention is to produces a final id that still doesn't exist and is not likely to be defined by the designer.

22. A HTML element, with tag name being "wic-debug", is provided to turn WIC info on or off, from log or HTML page, by having attributes set. WIC evaluates only the first `wic-debug` present in the document before initial template expansion. It then removes all `wic-debug` elements except the evaluated element when its `keep-configurations` setting is active. The saved debug settings are not reevaluated during template expansion, runtime cloning, or reset.
   - With [`keep-configurations`](behaviors.md#keep-configurations) active, designers can inspect the saved strings on templates and clipboards and the final accepted configurations on the elements that use them. WIC removes discarded expressions and list items from those elements.
   - `state-change`: logs instance state changes.
