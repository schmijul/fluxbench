# Robotics topology view

In Robotics → Build project, switch between the 3D assembly and Schematic view. Both read and modify the same versioned design graph, component identities and generic typed terminals. Select a block to inspect its corresponding 3D component. Select a terminal and another compatible terminal to add a wire. If the first terminal already has a wire, select **Start another wire** to extend the branch; the destination may also already be connected. The Connections editor can add branches directly via its terminal dropdowns.

A connected terminal with one wire selects that segment. A terminal with multiple wires never implicitly selects a segment to delete: choose the specific link by clicking it or using keyboard focus and Enter, or choose its W-number and endpoint pair in **Existing wires**. Removing a selected segment leaves all other segments intact.

The block diagram uses deterministic component columns, staggered terminal rows and separate routed wire segments. Shared connected nets use the same N label at all incident terminals; crossings are not junctions. The diagram does not change mechanical placement.

It is not a vendor pinout, standardized circuit schematic, electrical compatibility check or physical wiring simulation. Arbitrary custom assemblies still do not drive the original line follower simulation; the existing Electronics circuit editor remains separate. Stock simulation and assembly layout preserve their behavior.
