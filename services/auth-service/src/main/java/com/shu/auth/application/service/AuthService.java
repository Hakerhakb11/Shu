package com.shu.auth.application.service;

import com.shu.auth.application.dto.*;
import com.shu.auth.application.port.in.AuthUseCase;
import com.shu.auth.application.port.out.PasswordHasher;
import com.shu.auth.application.port.out.TokenProvider;
import com.shu.auth.application.port.out.TokenRevocationPort;
import com.shu.auth.domain.exception.AuthenticationException;
import com.shu.auth.domain.exception.ProfileValidationException;
import com.shu.auth.domain.exception.RegistrationException;
import com.shu.auth.domain.exception.UserNotFoundException;
import com.shu.auth.domain.model.RefreshSession;
import com.shu.auth.domain.model.Role;
import com.shu.auth.domain.model.User;
import com.shu.auth.domain.repository.RefreshSessionRepository;
import com.shu.auth.domain.repository.UserRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Collection;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;

@Service
public class AuthService implements AuthUseCase {
    private static final int MAX_AVATAR_LENGTH = 200_000;
    private static final int MAX_BATCH_IDS = 100;

    private final UserRepository users;
    private final RefreshSessionRepository sessions;
    private final PasswordHasher passwords;
    private final TokenProvider tokens;
    private final TokenRevocationPort revocations;
    private final long accessTtlSeconds;
    private final long refreshTtlDays;

    public AuthService(UserRepository users, RefreshSessionRepository sessions, PasswordHasher passwords,
            TokenProvider tokens, TokenRevocationPort revocations,
            @Value("${app.auth.access-token-ttl-seconds:900}") long accessTtlSeconds,
            @Value("${app.auth.refresh-token-ttl-days:30}") long refreshTtlDays) {
        this.users = users;
        this.sessions = sessions;
        this.passwords = passwords;
        this.tokens = tokens;
        this.revocations = revocations;
        this.accessTtlSeconds = accessTtlSeconds;
        this.refreshTtlDays = refreshTtlDays;
    }

    @Override
    @Transactional
    public RegisteredUser register(RegistrationCommand command) {
        String email = command.email().trim().toLowerCase(Locale.ROOT);
        Role role = command.role() != null ? command.role() : Role.CLIENT;
        if (email.isBlank() || command.password().length() < 6) {
            throw new RegistrationException("Неверные данные регистрации");
        }
        if (role != Role.CLIENT && role != Role.SELLER) {
            throw new RegistrationException("Регистрация доступна только для ролей CLIENT и SELLER");
        }
        if (users.findByEmail(email).isPresent()) {
            throw new RegistrationException("Пользователь с таким email уже существует");
        }

        String displayName;
        if (command.displayName() != null && !command.displayName().isBlank()) {
            String trimmed = command.displayName().trim();
            if (trimmed.length() < 2 || trimmed.length() > 100) {
                throw new RegistrationException("Имя на сайте должно содержать от 2 до 100 символов");
            }
            displayName = trimmed;
        } else {
            displayName = User.defaultDisplayName(email);
        }

        UUID userId = UUID.randomUUID();
        User user = new User(
                userId,
                email,
                passwords.hash(command.password()),
                role,
                displayName,
                User.defaultPublicId(userId),
                null);
        User saved = users.save(user);
        return new RegisteredUser(
                saved.id(),
                saved.email(),
                saved.role(),
                saved.displayName(),
                saved.publicId());
    }

    @Override
    @Transactional
    public AuthTokens login(LoginCommand command) {
        String email = command.email().trim().toLowerCase(Locale.ROOT);
        User user = users.findByEmail(email)
                .orElseThrow(() -> new AuthenticationException("Неверный email или пароль"));
        if (!passwords.matches(command.password(), user.passwordHash())) {
            throw new AuthenticationException("Неверный email или пароль");
        }
        return issueTokens(user);
    }

    @Override
    @Transactional
    public AuthTokens refresh(String refreshToken) {
        if (refreshToken == null || refreshToken.isBlank())
            throw new AuthenticationException("Refresh-токен отсутствует");
        String hash = hashRefreshToken(refreshToken);
        RefreshSession session = sessions.findActiveByHash(hash)
                .orElseThrow(() -> new AuthenticationException("Refresh-токен недействителен или истек"));
        if (session.expiresAt().isBefore(Instant.now()))
            throw new AuthenticationException("Refresh-токен недействителен или истек");
        User user = users.findById(session.userId())
                .orElseThrow(() -> new AuthenticationException("Пользователь не найден"));
        sessions.revoke(hash);
        return issueTokens(user);
    }

    @Override
    @Transactional
    public void logout(String refreshToken, String accessToken) {
        if (refreshToken != null && !refreshToken.isBlank())
            sessions.revoke(hashRefreshToken(refreshToken));
        if (accessToken != null && !accessToken.isBlank()) {
            try {
                TokenProvider.ParsedAccessToken parsed = tokens.parseAccessToken(accessToken);
                revocations.revokeAccessToken(parsed.jti(), parsed.expiresAt());
            } catch (RuntimeException ignored) {
                // Невалидный access-токен не должен раскрывать детали.
            }
        }
    }

    @Override
    @Transactional
    public AuthTokens becomeSeller(String accessToken, String refreshToken) {
        User user = requireAuthenticatedUser(accessToken);
        if (user.role() == Role.CLIENT) {
            user = users.save(new User(
                    user.id(),
                    user.email(),
                    user.passwordHash(),
                    Role.SELLER,
                    user.displayName(),
                    user.publicId(),
                    user.avatarUrl()));
        } else if (user.role() != Role.SELLER) {
            throw new RegistrationException("Переход в роль продавца доступен только для роли CLIENT");
        }
        if (refreshToken != null && !refreshToken.isBlank()) {
            sessions.revoke(hashRefreshToken(refreshToken));
        }
        return issueTokens(user);
    }

    @Override
    @Transactional(readOnly = true)
    public UserProfile getProfile(String accessToken) {
        User user = requireAuthenticatedUser(accessToken);
        return toUserProfile(user);
    }

    @Override
    @Transactional
    public UserProfile updateProfile(String accessToken, UpdateProfileCommand command) {
        User user = requireAuthenticatedUser(accessToken);
        if (command == null || command.displayName() == null) {
            throw new ProfileValidationException("Имя на сайте обязательно");
        }
        String displayName = command.displayName().trim();
        if (displayName.length() < 2 || displayName.length() > 100) {
            throw new ProfileValidationException("Имя на сайте должно содержать от 2 до 100 символов");
        }

        String avatarUrl = normalizeAndValidateAvatarUrl(command.avatarUrl());
        User updated = users.save(new User(
                user.id(),
                user.email(),
                user.passwordHash(),
                user.role(),
                displayName,
                user.publicId(),
                avatarUrl));
        return toUserProfile(updated);
    }

    @Override
    @Transactional(readOnly = true)
    public PublicUserProfile getPublicProfile(UUID userId) {
        if (userId == null) {
            throw new UserNotFoundException("Пользователь не найден");
        }
        User user = users.findById(userId)
                .orElseThrow(() -> new UserNotFoundException("Пользователь не найден"));
        return toPublicProfile(user);
    }

    @Override
    @Transactional(readOnly = true)
    public List<PublicUserProfile> getPublicProfiles(Collection<UUID> userIds) {
        if (userIds == null || userIds.isEmpty()) {
            return List.of();
        }
        List<UUID> uniqueIds = userIds.stream()
                .filter(Objects::nonNull)
                .distinct()
                .limit(MAX_BATCH_IDS)
                .toList();
        if (uniqueIds.isEmpty()) {
            return List.of();
        }
        return users.findAllByIds(uniqueIds).stream()
                .map(AuthService::toPublicProfile)
                .toList();
    }

    private User requireAuthenticatedUser(String accessToken) {
        if (accessToken == null || accessToken.isBlank()) {
            throw new AuthenticationException("Access-токен отсутствует");
        }
        TokenProvider.ParsedAccessToken parsed;
        try {
            parsed = tokens.parseAccessToken(accessToken);
        } catch (RuntimeException exception) {
            throw new AuthenticationException("Access-токен недействителен или истек");
        }
        UUID userId;
        try {
            userId = UUID.fromString(parsed.subject());
        } catch (IllegalArgumentException exception) {
            throw new AuthenticationException("Access-токен недействителен или истек");
        }
        return users.findById(userId)
                .orElseThrow(() -> new AuthenticationException("Пользователь не найден"));
    }

    private static String normalizeAndValidateAvatarUrl(String rawAvatarUrl) {
        if (rawAvatarUrl == null || rawAvatarUrl.isBlank()) {
            return null;
        }
        String trimmed = rawAvatarUrl.trim();
        if (trimmed.length() > MAX_AVATAR_LENGTH) {
            throw new ProfileValidationException("Размер аватара не должен превышать 200 КБ");
        }
        String lower = trimmed.toLowerCase(Locale.ROOT);
        boolean allowedHttp = lower.startsWith("https://") || lower.startsWith("http://");
        boolean allowedDataImage = lower.startsWith("data:image/png;base64,")
                || lower.startsWith("data:image/jpeg;base64,")
                || lower.startsWith("data:image/jpg;base64,")
                || lower.startsWith("data:image/webp;base64,")
                || lower.startsWith("data:image/gif;base64,");
        if (!allowedHttp && !allowedDataImage) {
            throw new ProfileValidationException(
                    "Аватар должен быть http(s)-ссылкой или изображением PNG/JPEG/WebP/GIF");
        }
        return trimmed;
    }

    private static UserProfile toUserProfile(User user) {
        return new UserProfile(
                user.id(),
                user.publicId(),
                user.email(),
                user.displayName(),
                user.avatarUrl(),
                user.role());
    }

    private static PublicUserProfile toPublicProfile(User user) {
        return new PublicUserProfile(
                user.id(),
                user.publicId(),
                user.displayName(),
                user.avatarUrl());
    }

    private AuthTokens issueTokens(User user) {
        String refreshToken = tokens.createRefreshToken();
        String refreshHash = hashRefreshToken(refreshToken);
        Instant expiresAt = Instant.now().plus(refreshTtlDays, ChronoUnit.DAYS);
        sessions.save(new RefreshSession(
                UUID.randomUUID(),
                user.id(),
                refreshHash,
                expiresAt,
                false));
        return new AuthTokens(
                tokens.createAccessToken(user),
                refreshToken,
                accessTtlSeconds);
    }

    public static String hashRefreshToken(String token) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception exception) {
            throw new IllegalStateException("Не удалось хэшировать refresh-токен", exception);
        }
    }
}
