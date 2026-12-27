package ai.workbench.modules.auth.model;

public record CsrfTokenResponse(String headerName, String token) {}
