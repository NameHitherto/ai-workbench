package ai.workbench.modules.auth;

import ai.workbench.common.annotation.RateLimit;
import ai.workbench.common.result.Result;
import ai.workbench.modules.auth.model.AccountPrincipal;
import ai.workbench.modules.auth.model.AuthConfigResponse;
import ai.workbench.modules.auth.model.ChangePasswordRequest;
import ai.workbench.modules.auth.model.CreateAccountRequest;
import ai.workbench.modules.auth.model.CsrfTokenResponse;
import ai.workbench.modules.auth.model.LoginRequest;
import ai.workbench.modules.auth.model.RegisterRequest;
import ai.workbench.modules.auth.model.ResetPasswordRequest;
import ai.workbench.modules.auth.model.SessionResponse;
import ai.workbench.modules.auth.model.UpdateUserStatusRequest;
import ai.workbench.modules.auth.model.UserAccountResponse;
import ai.workbench.modules.auth.service.AccountService;
import ai.workbench.modules.auth.service.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
@RequiredArgsConstructor
public class AuthController {
  private final AuthService authService;
  private final AccountService accountService;

  @GetMapping("/csrf")
  public Result<CsrfTokenResponse> csrf(HttpServletRequest request) {
    var csrfToken = (CsrfToken) request.getAttribute(CsrfToken.class.getName());
    if (csrfToken == null) {
      return Result.success(null);
    }
    return Result.success(new CsrfTokenResponse(csrfToken.getHeaderName(), csrfToken.getToken()));
  }

  @GetMapping("/config")
  public Result<AuthConfigResponse> config() {
    return Result.success(authService.getConfig());
  }

  @PostMapping("/login")
  @RateLimit(dimension = RateLimit.Dimension.IP, count = 8, timeUnit = RateLimit.TimeUnit.MINUTES)
  @RateLimit(count = 30, timeUnit = RateLimit.TimeUnit.MINUTES)
  public Result<SessionResponse> login(
      @Valid @RequestBody LoginRequest login,
      HttpServletRequest request,
      HttpServletResponse response) {
    return Result.success(authService.login(login, request, response));
  }

  @PostMapping("/register")
  @RateLimit(dimension = RateLimit.Dimension.IP, count = 5, timeUnit = RateLimit.TimeUnit.MINUTES)
  @RateLimit(count = 30, timeUnit = RateLimit.TimeUnit.MINUTES)
  public Result<SessionResponse> register(
      @Valid @RequestBody RegisterRequest register,
      HttpServletRequest request,
      HttpServletResponse response) {
    return Result.success(authService.register(register, request, response));
  }

  @GetMapping("/session")
  public Result<SessionResponse> session(@AuthenticationPrincipal AccountPrincipal account) {
    return Result.success(
        new SessionResponse(account.getUserId(), account.getUsername(), account.isAdmin()));
  }

  @PutMapping("/password")
  public Result<Void> changePassword(
      @AuthenticationPrincipal AccountPrincipal account,
      @Valid @RequestBody ChangePasswordRequest request,
      HttpSession session) {
    accountService.changeOwnPassword(account, request);
    session.invalidate();
    SecurityContextHolder.clearContext();
    return Result.success();
  }

  @GetMapping("/users")
  public Result<List<UserAccountResponse>> listUsers() {
    return Result.success(accountService.listUsers());
  }

  @PostMapping("/users")
  public Result<UserAccountResponse> createUser(@Valid @RequestBody CreateAccountRequest request) {
    return Result.success(accountService.createUser(request));
  }

  @PatchMapping("/users/{id}/status")
  public Result<UserAccountResponse> updateUserStatus(
      @PathVariable Long id, @Valid @RequestBody UpdateUserStatusRequest request) {
    return Result.success(accountService.updateUserStatus(id, request));
  }

  @PutMapping("/users/{id}/password")
  public Result<Void> resetUserPassword(
      @PathVariable Long id, @Valid @RequestBody ResetPasswordRequest request) {
    accountService.resetUserPassword(id, request);
    return Result.success();
  }
}
