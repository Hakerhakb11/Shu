package com.shu.auth.application.port.in;

import com.shu.auth.application.dto.*;
import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface AuthUseCase {
    RegisteredUser register(RegistrationCommand command);
    AuthTokens login(LoginCommand command);
    AuthTokens refresh(String refreshToken);
    void logout(String refreshToken, String accessToken);
    AuthTokens becomeSeller(String accessToken, String refreshToken);
    UserProfile getProfile(String accessToken);
    UserProfile updateProfile(String accessToken, UpdateProfileCommand command);
    PublicUserProfile getPublicProfile(UUID userId);
    List<PublicUserProfile> getPublicProfiles(Collection<UUID> userIds);
}
