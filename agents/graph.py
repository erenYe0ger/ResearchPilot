from langgraph.graph import END, START, StateGraph

from agents.nodes.critic import critic_node
from agents.nodes.planner import planner_node
from agents.nodes.researcher import researcher_node
from agents.nodes.writer import writer_node
from agents.state import AgentState


def _route_after_critic(state: AgentState) -> str:
    if state.get("is_approved"):
        return END
    if state.get("revision_count", 0) >= state.get("max_revisions", 2):
        return END
    return "writer"


def build_graph():
    builder = StateGraph(AgentState)

    builder.add_node("planner", planner_node)
    builder.add_node("researcher", researcher_node)
    builder.add_node("writer", writer_node)
    builder.add_node("critic", critic_node)

    builder.add_edge(START, "planner")
    builder.add_edge("planner", "researcher")
    builder.add_edge("researcher", "writer")
    builder.add_edge("writer", "critic")
    builder.add_conditional_edges(
        "critic",
        _route_after_critic,
        {"writer": "writer", END: END},
    )

    return builder.compile()


graph = build_graph()
