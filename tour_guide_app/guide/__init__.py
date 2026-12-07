"""ThreeCore Smart Tour Guide — backend package.

Modules:
    config        Typed configuration objects (values are set at the top of app.py).
    knowledge     Loader/validator for the verified heritage data (data/patrimoniu.json).
    navigation    Dead-reckoning math: poses, route planning, segment splitting.
    robot_client  Transport to the robot: real ESP32 over HTTP, or a simulator.
    events        In-process pub/sub used to stream robot state to every browser (SSE).
    controller    Owns the robot pose and the `is_moving` lock; executes movement plans.
    llm           Gemini "brain" (Contract 1 JSON) + offline rule-based fallback.
    sessions      Per-visitor conversation history.
    service       Orchestrates chat -> decision -> robot action.
"""
