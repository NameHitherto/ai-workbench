package ai.workbench.modules.auth.model;

public record SessionResponse(Long id, String username, boolean admin) {}
