# Levoh

Shared spending budgets for chains of AI agents, built on MOI's authority layer.

A shop owner gives one agent a monthly budget. That agent hands smaller slices to other agents, and those can hand smaller slices on. MOI proves every link in that chain and checks each order against the limits of the agent that placed it. What MOI does not do is add up spending across the whole chain, so three agents can each stay inside their own limits and still overspend the owner's budget. Levoh adds that missing check.

Status: work in progress. The core rules and tests are in. The app and the on-chain connection are being added.

Built for the MOI DevX Hackathon.
